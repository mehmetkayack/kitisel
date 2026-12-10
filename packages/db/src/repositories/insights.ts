import { createHash } from 'node:crypto';
import { fn, col, Op } from 'sequelize';
import { GscSyncRun, ImpactAction, Opportunity, ProductEvent } from '../models';
import type { GscSyncKind, ImpactActionKind, OpportunityKind, OpportunityStatus } from '../models';
import { withoutTenantGuard } from '../tenant-guard';

const keyHash = (type: string, key: string) => createHash('sha256').update(`${type}:${key}`).digest('hex').slice(0, 16);

/** Eşitleme kaydı site başına bu kadar tur tutulur. */
const SYNC_RUNS_KEPT = 60;

export const gscSyncRunsRepository = {
  start(orgId: string, siteId: string, kind: GscSyncKind, fromDate: string, toDate: string) {
    return GscSyncRun.create({ organizationId: orgId, siteId, kind, fromDate, toDate, startedAt: new Date() });
  },

  async finish(orgId: string, id: string, result: { rows: number; error?: string | null }): Promise<void> {
    await GscSyncRun.update(
      { status: result.error ? 'failed' : 'done', rows: result.rows, error: result.error ?? null, finishedAt: new Date() },
      { where: { organizationId: orgId, id } },
    );
  },

  /** Son turlar (yeniden eskiye); eski kayıtlar budanır. */
  async recent(orgId: string, siteId: string, limit = 10) {
    const rows = await GscSyncRun.findAll({ where: { organizationId: orgId, siteId }, order: [['startedAt', 'DESC'], ['id', 'DESC']], limit: SYNC_RUNS_KEPT + 1 });
    const extra = rows.slice(SYNC_RUNS_KEPT);
    if (extra.length) await GscSyncRun.destroy({ where: { organizationId: orgId, siteId, id: { [Op.in]: extra.map((r) => r.id) } } });
    return rows.slice(0, limit);
  },
};

export interface OpportunityInputRow {
  type: OpportunityKind;
  key: string;
  page: string | null;
  query: string | null;
  data: Record<string, unknown>;
  estimatedClicks: number;
  effort: number;
  confidence: number;
  score: number;
}

/** Kullanıcının kapattığı (alakasız, yapıldı) fırsatlar yeniden hesapta açılmaz. */
const KEEP_STATUS: OpportunityStatus[] = ['dismissed', 'done'];

export const opportunitiesRepository = {
  /**
   * Hesaplanan kartları yazar: var olanın metrikleri güncellenir, durumu korunur (süresi geçen "sonra" yeniden
   * açılır); bu hesapta görünmeyen açık/ertelenmiş kartlar `expired` olur (veri değişti, fırsat kalmadı).
   */
  async sync(orgId: string, siteId: string, cards: OpportunityInputRow[], now = new Date()): Promise<void> {
    const existing = await Opportunity.findAll({ where: { organizationId: orgId, siteId } });
    const byKey = new Map(existing.map((o) => [`${o.type}:${o.keyHash}`, o]));
    const seen = new Set<string>();
    for (const c of cards) {
      const hash = keyHash(c.type, c.key);
      const id = `${c.type}:${hash}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const values = {
        page: c.page?.slice(0, 2048) ?? null,
        query: c.query?.slice(0, 500) ?? null,
        data: c.data,
        estimatedClicks: c.estimatedClicks,
        effort: c.effort,
        confidence: c.confidence.toFixed(2),
        score: c.score.toFixed(2),
        lastSeenAt: now,
      };
      const cur = byKey.get(id);
      if (!cur) {
        await Opportunity.create({ organizationId: orgId, siteId, type: c.type, keyHash: hash, ...values });
        continue;
      }
      const reopen = cur.status === 'expired' || (cur.status === 'snoozed' && (!cur.snoozedUntil || cur.snoozedUntil <= now));
      await cur.update({ ...values, ...(reopen ? { status: 'open' as const, snoozedUntil: null } : {}) });
    }
    const gone = existing.filter((o) => !seen.has(`${o.type}:${o.keyHash}`) && !KEEP_STATUS.includes(o.status) && o.status !== 'expired');
    if (gone.length) await Opportunity.update({ status: 'expired' }, { where: { organizationId: orgId, siteId, id: { [Op.in]: gone.map((o) => o.id) } } });
  },

  /** Açık kartlar (süresi dolan "sonra" dahil), skora göre. */
  open(orgId: string, siteId: string, now = new Date()) {
    return Opportunity.findAll({
      where: {
        organizationId: orgId,
        siteId,
        [Op.or]: [{ status: 'open' }, { status: 'snoozed', snoozedUntil: { [Op.lte]: now } }],
      },
      order: [['score', 'DESC'], ['estimatedClicks', 'DESC'], ['id', 'ASC']],
    });
  },

  /** Durum sayıları (boş ekran ve özet için). */
  async counts(orgId: string, siteId: string): Promise<Record<OpportunityStatus, number>> {
    const rows = (await Opportunity.findAll({
      where: { organizationId: orgId, siteId },
      attributes: ['status', [fn('COUNT', col('id')), 'count']],
      group: ['status'],
      raw: true,
    })) as unknown as { status: OpportunityStatus; count: string }[];
    const out: Record<OpportunityStatus, number> = { open: 0, snoozed: 0, dismissed: 0, done: 0, expired: 0 };
    for (const r of rows) out[r.status] = Number(r.count);
    return out;
  },

  findById(orgId: string, siteId: string, id: string) {
    return Opportunity.findOne({ where: { organizationId: orgId, siteId, id } });
  },

  async setStatus(
    orgId: string,
    siteId: string,
    id: string,
    patch: { status: OpportunityStatus; snoozedUntil?: Date | null; dismissReason?: string | null; doneAt?: Date | null },
  ): Promise<void> {
    await Opportunity.update(patch, { where: { organizationId: orgId, siteId, id } });
  },
};

export type ProductEventName =
  | 'signup'
  | 'gsc_connected'
  | 'first_insights_viewed'
  | 'action_clicked'
  | 'action_completed'
  | 'action_snoozed'
  | 'action_dismissed'
  | 'content_generated'
  | 'wp_published'
  | 'impact_report_viewed'
  | 'plan_upgraded'
  | 'plan_cancelled';

export type ProductEventProps = Record<string, string | number | boolean | null>;

export const productEventsRepository = {
  /** Olay yazılır; analitik hatası işlemi asla düşürmez. */
  async record(name: ProductEventName, opts: { orgId?: string | null; userId?: string | null; props?: ProductEventProps } = {}): Promise<void> {
    await ProductEvent.create({ name, organizationId: opts.orgId ?? null, userId: opts.userId ?? null, props: opts.props ?? null }).catch(() => undefined);
  },

  /** Organizasyonda bu olay daha önce yazıldı mı (tek seferlik olaylar: ilk fırsat listesi). */
  async exists(name: ProductEventName, orgId: string): Promise<boolean> {
    return (await ProductEvent.count({ where: { name, organizationId: orgId } })) > 0;
  },

  /** Admin: dönemdeki olay sayıları ve tekil organizasyon sayıları (tüm kiracılar). */
  async summary(since: Date): Promise<{ name: string; events: number; organizations: number }[]> {
    const rows = (await withoutTenantGuard(() =>
      ProductEvent.findAll({
        where: { createdAt: { [Op.gte]: since } },
        attributes: ['name', [fn('COUNT', col('id')), 'events'], [fn('COUNT', fn('DISTINCT', col('organization_id'))), 'organizations']],
        group: ['name'],
        raw: true,
      }),
    )) as unknown as { name: string; events: string; organizations: string }[];
    return rows.map((r) => ({ name: r.name, events: Number(r.events), organizations: Number(r.organizations) }));
  },
};

export interface ImpactActionInput {
  kind: ImpactActionKind;
  sourceId: string;
  opportunityType?: string | null;
  title: string;
  page: string;
  doneAt: Date;
}

/** Etki takibi aksiyonları (plan 1.6). Kaynak başına tek satır; kaynak geri alınınca silinir. */
export const impactActionsRepository = {
  async record(orgId: string, siteId: string, input: ImpactActionInput): Promise<void> {
    const values = {
      opportunityType: input.opportunityType ?? null,
      title: input.title.slice(0, 500),
      page: input.page.slice(0, 2048),
      doneAt: input.doneAt,
    };
    const cur = await ImpactAction.findOne({ where: { organizationId: orgId, siteId, kind: input.kind, sourceId: input.sourceId } });
    if (cur) await cur.update(values);
    else await ImpactAction.create({ organizationId: orgId, siteId, kind: input.kind, sourceId: input.sourceId, ...values });
  },

  async remove(orgId: string, siteId: string, kind: ImpactActionKind, sourceId: string): Promise<void> {
    await ImpactAction.destroy({ where: { organizationId: orgId, siteId, kind, sourceId } });
  },

  list(orgId: string, siteId: string, limit = 200) {
    return ImpactAction.findAll({ where: { organizationId: orgId, siteId }, order: [['doneAt', 'DESC'], ['id', 'DESC']], limit });
  },

  findById(orgId: string, siteId: string, id: string) {
    return ImpactAction.findOne({ where: { organizationId: orgId, siteId, id } });
  },
};
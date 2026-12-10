import { existingPagesRepository, gscConnectionsRepository, gscMetricsRepository, impactActionsRepository, opportunitiesRepository, productEventsRepository } from '@upvine/db';
import type { Opportunity } from '@upvine/db';
import { OPPORTUNITY_SNOOZE_DAYS, WEEKLY_ACTIONS_LIMIT } from '@upvine/shared';
import type { OpportunitiesDto, OpportunityActionInput, OpportunityDto } from '@upvine/shared';
import { AppError } from '../../lib/errors';
import { EDIT_ROLES, isStale, loadSite, requireRole } from '../sites/sites.service';
import type { SiteContext } from '../sites/sites.service';

/** Karar motorunun dönemi (worker ile aynı) */
const PERIOD_DAYS = 28;
/** Bu kadar gösterimin altında "yeterli veri yok" (fırsat motoruyla aynı eşik) */
const MIN_SITE_IMPRESSIONS = 100;

const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** Adres karşılaştırması: şema, www ve sondaki eğik çizgi farkı yok sayılır */
const urlKey = (url: string) => url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');

function toDto(o: Opportunity, posts: Map<string, string>): OpportunityDto {
  const data = o.data as OpportunityDto['evidence'];
  return {
    id: o.id,
    type: o.type,
    page: o.page,
    query: o.query,
    estimatedClicks: o.estimatedClicks,
    effort: o.effort,
    confidence: Number(o.confidence),
    score: Number(o.score),
    status: o.status,
    doneAt: o.doneAt?.toISOString() ?? null,
    evidence: { ...data, thresholds: data.thresholds ?? {} },
    postId: o.page ? (posts.get(urlKey(o.page)) ?? null) : null,
  };
}

/**
 * "Bu hafta yapılacaklar" (plan 1.3): öncelik sırasıyla en fazla 5 açık fırsat. Kartlar worker'da eşitleme
 * sonrası hesaplanır; burada sadece okunur ve kullanıcının kararı (sonra, alakasız, yapıldı) yazılır.
 */
export function createOpportunitiesService() {
  return {
    async list(ctx: SiteContext, siteId: string): Promise<OpportunitiesDto> {
      await loadSite(ctx, siteId);
      const conn = await gscConnectionsRepository.findForSite(ctx.orgId, siteId);
      const empty = { computedAt: null, period: null, historyReady: false, items: [], openCount: 0, doneCount: 0 };
      if (!conn?.property) return { state: 'not_connected', ...empty };
      const syncing = conn.syncStatus === 'running' && !isStale(conn.syncStatus, conn.syncStartedAt, conn.updatedAt);
      if (!conn.opportunitiesAt) return { state: syncing || conn.syncStatus === 'idle' ? 'syncing' : 'insufficient_data', ...empty, historyReady: !!conn.backfilledAt };

      const latest = await gscMetricsRepository.latestDate(ctx.orgId, siteId);
      const period = latest ? { from: shift(latest, -(PERIOD_DAYS - 1)), to: latest } : null;
      const [open, counts, posts, totals] = await Promise.all([
        opportunitiesRepository.open(ctx.orgId, siteId),
        opportunitiesRepository.counts(ctx.orgId, siteId),
        existingPagesRepository.listCmsPosts(ctx.orgId, siteId),
        period ? gscMetricsRepository.dailyTotals(ctx.orgId, siteId, period.from, period.to) : Promise.resolve([]),
      ]);
      const postIds = new Map(posts.map((p) => [urlKey(p.url), p.id]));
      const impressions = totals.reduce((a, d) => a + d.impressions, 0);
      const state = open.length === 0 && impressions < MIN_SITE_IMPRESSIONS ? 'insufficient_data' : 'ready';
      const items = open.slice(0, WEEKLY_ACTIONS_LIMIT).map((o) => toDto(o, postIds));

      // Aktivasyon olayı: organizasyonun ilk fırsat listesi
      if (items.length > 0 && !(await productEventsRepository.exists('first_insights_viewed', ctx.orgId))) {
        await productEventsRepository.record('first_insights_viewed', { orgId: ctx.orgId, userId: ctx.userId, props: { cards: open.length } });
      }
      return {
        state,
        computedAt: conn.opportunitiesAt.toISOString(),
        period,
        historyReady: !!conn.backfilledAt,
        items,
        openCount: open.length,
        doneCount: counts.done,
      };
    },

    /** Kullanıcının kararı. "Yap" sadece ölçülür; "Sonra" 7 gün gizler; "Alakasız" sebebiyle kapatır. */
    async act(ctx: SiteContext, siteId: string, id: string, input: OpportunityActionInput): Promise<OpportunityDto> {
      requireRole(ctx, EDIT_ROLES);
      await loadSite(ctx, siteId);
      const o = await opportunitiesRepository.findById(ctx.orgId, siteId, id);
      if (!o) throw new AppError('not_found');
      const props = { type: o.type, estimatedClicks: o.estimatedClicks };
      const now = new Date();
      switch (input.action) {
        case 'start':
          await productEventsRepository.record('action_clicked', { orgId: ctx.orgId, userId: ctx.userId, props });
          break;
        case 'snooze':
          await opportunitiesRepository.setStatus(ctx.orgId, siteId, id, { status: 'snoozed', snoozedUntil: new Date(now.getTime() + OPPORTUNITY_SNOOZE_DAYS * 86_400_000) });
          await productEventsRepository.record('action_snoozed', { orgId: ctx.orgId, userId: ctx.userId, props });
          break;
        case 'dismiss':
          await opportunitiesRepository.setStatus(ctx.orgId, siteId, id, { status: 'dismissed', dismissReason: input.reason });
          await productEventsRepository.record('action_dismissed', { orgId: ctx.orgId, userId: ctx.userId, props: { ...props, reason: input.reason } });
          break;
        case 'done':
          await opportunitiesRepository.setStatus(ctx.orgId, siteId, id, { status: 'done', doneAt: now });
          // Etki takibi: sayfası olan kartlar ölçülür (içerik boşluğunda sayfa yok; yazı yayınlanınca ölçülür)
          if (o.page) await impactActionsRepository.record(ctx.orgId, siteId, { kind: 'opportunity', sourceId: o.id, opportunityType: o.type, title: o.query ?? o.page, page: o.page, doneAt: now });
          await productEventsRepository.record('action_completed', { orgId: ctx.orgId, userId: ctx.userId, props });
          break;
        case 'reopen':
          await opportunitiesRepository.setStatus(ctx.orgId, siteId, id, { status: 'open', snoozedUntil: null, dismissReason: null, doneAt: null });
          await impactActionsRepository.remove(ctx.orgId, siteId, 'opportunity', o.id);
          break;
      }
      const updated = (await opportunitiesRepository.findById(ctx.orgId, siteId, id))!;
      const posts = await existingPagesRepository.listCmsPosts(ctx.orgId, siteId);
      return toDto(updated, new Map(posts.map((p) => [urlKey(p.url), p.id])));
    },
  };
}

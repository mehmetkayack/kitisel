import { Op } from 'sequelize';
import type { Transaction, WhereOptions } from 'sequelize';
import { addBillingInterval } from '@upvine/config';
import { BillingCard, BillingOrder, Organization } from '../models';
import { auditLogsRepository } from './audit-logs';
import type { BillingMethod, BillingOrderStatus } from '../models';
import { withoutTenantGuard } from '../tenant-guard';

export type BillingOrderData = Pick<
  BillingOrder,
  | 'userId'
  | 'reference'
  | 'plan'
  | 'interval'
  | 'method'
  | 'netCents'
  | 'vatRate'
  | 'vatCents'
  | 'totalCents'
  | 'transferCurrency'
  | 'exchangeRate'
  | 'transferAmountMinor'
  | 'billingType'
  | 'billingName'
  | 'billingEmail'
  | 'billingPhone'
  | 'billingAddress'
  | 'billingCountry'
  | 'taxId'
  | 'taxOffice'
  | 'locale'
  | 'testMode'
> &
  Partial<Pick<BillingOrder, 'kind' | 'storeCard' | 'clientIp'>>;

export type BillingOrderPatch = Partial<
  Pick<BillingOrder, 'status' | 'paidCents' | 'failureCode' | 'failureMessage' | 'periodStart' | 'periodEnd' | 'paidAt' | 'processedBy' | 'adminNote' | 'testMode'>
>;

function likeTerm(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Ödeme siparişleri. Organizasyon işlemleri `orgId` ile; PayTR bildirimi ve admin tüm kiracılarda. */
export const billingOrdersRepository = {
  create(orgId: string, data: BillingOrderData) {
    return BillingOrder.create({ ...data, organizationId: orgId });
  },

  async referenceExists(reference: string): Promise<boolean> {
    return (await withoutTenantGuard(() => BillingOrder.count({ where: { reference } }))) > 0;
  },

  findForOrg(orgId: string, id: string) {
    return BillingOrder.findOne({ where: { organizationId: orgId, id } });
  },

  listForOrg(orgId: string, limit = 20) {
    return BillingOrder.findAll({ where: { organizationId: orgId }, order: [['id', 'DESC']], limit });
  },

  /** Ödeme sayfasında gösterilen bekleyen havale (en yenisi) */
  latestPendingTransfer(orgId: string) {
    return BillingOrder.findOne({ where: { organizationId: orgId, method: 'bank_transfer', status: 'pending' }, order: [['id', 'DESC']] });
  },

  async setClientIp(orgId: string, id: string, clientIp: string): Promise<void> {
    await BillingOrder.update({ clientIp }, { where: { organizationId: orgId, id } });
  },

  async updateForOrg(orgId: string, id: string, patch: BillingOrderPatch, t?: Transaction): Promise<void> {
    await BillingOrder.update(patch, { where: { organizationId: orgId, id }, transaction: t });
  },

  /** PayTR bildirimi: sipariş referansla bulunur (oturum yok). İşlem içinde satır kilitlenir. */
  findByReference(reference: string, t?: Transaction) {
    return withoutTenantGuard(() => BillingOrder.findOne({ where: { reference }, transaction: t, lock: t ? t.LOCK.UPDATE : undefined }));
  },

  /** Admin: tüm siparişler (organizasyon adıyla) */
  async adminList({ cursor, limit, q, status, method }: { cursor?: string; limit: number; q?: string; status?: BillingOrderStatus; method?: BillingMethod }) {
    const where: WhereOptions = {
      ...(cursor ? { id: { [Op.lt]: cursor } } : {}),
      ...(status ? { status } : {}),
      ...(method ? { method } : {}),
      ...(q
        ? { [Op.or]: [{ reference: { [Op.like]: likeTerm(q) } }, { billingName: { [Op.like]: likeTerm(q) } }, { billingEmail: { [Op.like]: likeTerm(q) } }] }
        : {}),
    };
    const rows = await withoutTenantGuard(() =>
      BillingOrder.findAll({ where, include: [{ model: Organization, as: 'organization', paranoid: false }], order: [['id', 'DESC']], limit: limit + 1 }),
    );
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
  },

  adminFind(id: string, t?: Transaction) {
    return withoutTenantGuard(() =>
      BillingOrder.findByPk(id, { include: [{ model: Organization, as: 'organization', paranoid: false }], transaction: t, lock: t ? t.LOCK.UPDATE : undefined }),
    );
  },

  /**
   * Siparişi ödendi yapar ve paketi açar (kart bildirimi, havale onayı, otomatik yenileme). Sipariş ve organizasyon
   * satırları kilitlenir: aynı bildirim iki kez gelse ya da iki ödeme aynı anda onaylansa da dönem bir kez uzar.
   * Zaten ödenmişse null. Aynı paket hâlâ açıksa (ek süre dahil değil) yeni dönem mevcut dönemin sonundan başlar.
   */
  async activatePaid(reference: string, paidCents: number, extra: { processedBy?: string; adminNote?: string | null; testMode?: boolean } = {}): Promise<BillingOrder | null> {
    return Organization.sequelize!.transaction(async (t) => {
      const order = await billingOrdersRepository.findByReference(reference, t);
      if (!order || order.status === 'paid') return null;
      const org = await billingOrgRepository.findForUpdate(order.organizationId, t);
      if (!org) return null;
      const now = new Date();
      const samePlan = org.planSource === 'paid' && org.plan === order.plan && !!org.currentPeriodEnd;
      // Yenileme: dönem kesintisiz uzar (ek süredeki gecikmeli tahsilatta da dönem sonundan); yeni ödeme: dönem hâlâ açıksa sonundan
      const periodStart = samePlan && (order.kind === 'renewal' || org.currentPeriodEnd! > now) ? org.currentPeriodEnd! : now;
      const periodEnd = addBillingInterval(periodStart, order.interval);
      await billingOrgRepository.setPeriod(org.id, { plan: order.plan, planStatus: 'active', planSource: 'paid', currentPeriodEnd: periodEnd }, t);
      await Organization.update({ billingInterval: order.interval }, { where: { id: org.id }, transaction: t });
      await billingOrdersRepository.updateForOrg(
        org.id,
        order.id,
        {
          status: 'paid',
          paidCents,
          paidAt: now,
          periodStart,
          periodEnd,
          failureCode: null,
          failureMessage: null,
          ...(extra.processedBy ? { processedBy: extra.processedBy } : {}),
          ...(extra.adminNote !== undefined ? { adminNote: extra.adminNote } : {}),
          ...(extra.testMode !== undefined ? { testMode: extra.testMode } : {}),
        },
        t,
      );
      await auditLogsRepository.record(
        {
          action: 'billing.order_paid',
          userId: extra.processedBy ?? order.userId,
          orgId: org.id,
          targetType: 'billing_order',
          targetId: order.id,
          metadata: { reference, method: order.method, kind: order.kind, plan: order.plan, interval: order.interval, paidCents, periodEnd: periodEnd.toISOString() },
        },
        t,
      );
      return billingOrdersRepository.findByReference(reference, t);
    });
  },

  /** Bu organizasyonun sonucu beklenen otomatik yenileme siparişi (aynı anda ikinci çekim başlatılmaz) */
  pendingRenewal(orgId: string) {
    return BillingOrder.findOne({ where: { organizationId: orgId, kind: 'renewal', status: 'pending' }, order: [['id', 'DESC']] });
  },

  /** En son otomatik yenileme siparişi (başarısızlık e-postası için) */
  latestRenewal(orgId: string) {
    return BillingOrder.findOne({ where: { organizationId: orgId, kind: 'renewal' }, order: [['id', 'DESC']] });
  },

  /** Sonucu `olderThan`'dan beri gelmemiş otomatik yenilemeler (Durum Sorgu ile kontrol edilir) */
  staleRenewals(olderThan: Date) {
    return withoutTenantGuard(() => BillingOrder.findAll({ where: { kind: 'renewal', status: 'pending', createdAt: { [Op.lte]: olderThan } }, limit: 50 }));
  },

  /** Admin menüsündeki rozet: onay bekleyen havaleler */
  countPendingTransfers() {
    return withoutTenantGuard(() => BillingOrder.count({ where: { method: 'bank_transfer', status: 'pending' } }));
  },
};

export type BillingProfilePatch = Partial<
  Pick<Organization, 'billingType' | 'billingName' | 'billingAddress' | 'billingCountry' | 'taxId' | 'taxOffice' | 'billingPhone'>
>;

export type PeriodPatch = Pick<Organization, 'plan' | 'planStatus' | 'planSource' | 'currentPeriodEnd'>;

/** Organizasyonun ödeme alanları (paket dönemi, fatura bilgileri, hatırlatma) */
export const billingOrgRepository = {
  /** Etkinleştirmede organizasyon satırı kilitlenir: aynı anda gelen iki ödeme dönemi doğru uzatsın */
  findForUpdate(orgId: string, t: Transaction) {
    return Organization.findByPk(orgId, { transaction: t, lock: t.LOCK.UPDATE });
  },

  /** Yeni dönem: hatırlatma, ek süre ve yeniden deneme durumu sıfırlanır */
  async setPeriod(orgId: string, patch: PeriodPatch, t?: Transaction): Promise<void> {
    await Organization.update(
      { ...patch, entitlementExpiresAt: null, renewalRemindedFor: null, graceUntil: null, renewalAttempts: 0, nextRenewalAttemptAt: null, renewalFailureNotifiedFor: null },
      { where: { id: orgId }, transaction: t },
    );
  },

  async setAutoRenew(orgId: string, autoRenew: boolean, t?: Transaction): Promise<void> {
    await Organization.update(
      // Kapatılınca bekleyen yeniden denemeler de durur (ek süre biter)
      autoRenew ? { autoRenew } : { autoRenew, graceUntil: null, nextRenewalAttemptAt: null },
      { where: { id: orgId }, transaction: t },
    );
  },

  /**
   * Otomatik çekim zamanı gelenler: kartla abonelik, ödemeli paket, dönem sonu geçmiş, (yeniden deneme zamanı geldiyse)
   * ve ek süre bitmemiş. Kart kaydı ve bekleyen sipariş kontrolü çağıranda.
   */
  dueForRenewal(now: Date) {
    return Organization.findAll({
      where: {
        autoRenew: true,
        planSource: 'paid',
        currentPeriodEnd: { [Op.lte]: now },
        [Op.and]: [
          { [Op.or]: [{ nextRenewalAttemptAt: null }, { nextRenewalAttemptAt: { [Op.lte]: now } }] },
          { [Op.or]: [{ graceUntil: null }, { graceUntil: { [Op.gt]: now } }] },
        ],
      },
      limit: 50,
    });
  },

  async recordRenewalAttempt(orgId: string, patch: Pick<Organization, 'renewalAttempts' | 'nextRenewalAttemptAt' | 'graceUntil'>): Promise<void> {
    await Organization.update(patch, { where: { id: orgId } });
  },

  /** Otomatik çekimi başarısız olup ek sürede olanlar */
  inGrace(now: Date) {
    return Organization.findAll({ where: { planSource: 'paid', graceUntil: { [Op.gt]: now } }, limit: 200 });
  },

  async markRenewalFailureNotified(orgId: string, periodEnd: Date): Promise<void> {
    await Organization.update({ renewalFailureNotifiedFor: periodEnd }, { where: { id: orgId } });
  },

  async saveProfile(orgId: string, patch: BillingProfilePatch, t?: Transaction): Promise<void> {
    await Organization.update(patch, { where: { id: orgId }, transaction: t });
  },

  /** Hatırlatma zamanı gelen ödemeli organizasyonlar: dönem sonu (şimdi, şimdi + gün] ve bu dönem için hatırlatılmamış */
  async dueForReminder(now: Date, until: Date) {
    const rows = await Organization.findAll({
      where: { planSource: 'paid', currentPeriodEnd: { [Op.gt]: now, [Op.lte]: until } },
    });
    return rows.filter((o) => !o.renewalRemindedFor || o.renewalRemindedFor.getTime() !== o.currentPeriodEnd?.getTime());
  },

  async markReminded(orgId: string, periodEnd: Date): Promise<void> {
    await Organization.update({ renewalRemindedFor: periodEnd }, { where: { id: orgId } });
  },

  /** Dönemi (ve varsa ek süresi) biten ödemeli paketler: durum "süresi doldu" (haklar `entitlementActive` ile denemeye döner) */
  async markLapsed(now: Date): Promise<number> {
    const [count] = await Organization.update(
      { planStatus: 'past_due', nextRenewalAttemptAt: null },
      {
        where: {
          planSource: 'paid',
          planStatus: 'active',
          currentPeriodEnd: { [Op.lte]: now },
          [Op.or]: [{ graceUntil: null }, { graceUntil: { [Op.lte]: now } }],
        },
      },
    );
    return count;
  },
};

export type BillingCardData = Pick<BillingCard, 'ciphertext' | 'iv' | 'authTag' | 'keyVersion' | 'last4' | 'schema' | 'bank' | 'brand' | 'expiryMonth' | 'expiryYear' | 'userIp'>;

/** Kayıtlı kart: organizasyon başına bir tane (yeni kart eskisinin yerine geçer) */
export const billingCardsRepository = {
  findForOrg(orgId: string, t?: Transaction) {
    return BillingCard.findOne({ where: { organizationId: orgId }, transaction: t });
  },

  async save(orgId: string, data: BillingCardData, t?: Transaction): Promise<BillingCard> {
    await BillingCard.destroy({ where: { organizationId: orgId }, transaction: t });
    return BillingCard.create({ ...data, organizationId: orgId }, { transaction: t });
  },

  async remove(orgId: string, t?: Transaction): Promise<void> {
    await BillingCard.destroy({ where: { organizationId: orgId }, transaction: t });
  },
};

import { randomInt } from 'node:crypto';
import { isLocale, orderAmounts, PLANS, RENEWAL_GRACE_HOURS, RENEWAL_REMINDER_DAYS, RENEWAL_RETRY_DAYS } from '@upvine/config';
import type { Locale, PlanCode } from '@upvine/config';
import type { Env } from '@upvine/config/env';
import { fetchTcmbUsdRate } from '@upvine/billing';
import type { CardPaymentProvider } from '@upvine/billing';
import { billingCardsRepository, billingOrdersRepository, billingOrgRepository, membershipsRepository, organizationsRepository, productEventsRepository, usersRepository } from '@upvine/db';
import type { BillingOrder, Organization } from '@upvine/db';
import { renderAutoRenewNotice, renderPaymentFailed, renderPaymentReceived, renderRenewalReminder } from '@upvine/email';
import type { Mailer } from '@upvine/email';
import { decryptJson } from '@upvine/publishers';
import type { Logger } from 'pino';

export interface BillingTickDeps {
  env: Env;
  mailer: Mailer;
  logger: Logger;
  /** PayTR (yoksa otomatik yenileme yapılmaz) */
  card?: CardPaymentProvider | null;
  /** TCMB kuru (TL tahsilat); testlerde sahte */
  fetch?: typeof fetch;
}

export interface BillingTickResult {
  reminded: number;
  lapsed: number;
  charged: number;
  failed: number;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** Sonucu bildirimle gelmeyen çekim bu kadar sonra Durum Sorgu ile kontrol edilir */
const STALE_RENEWAL_MS = 30 * 60_000;

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
async function newReference(): Promise<string> {
  for (let i = 0; i < 5; i++) {
    let ref = 'KT';
    for (let j = 0; j < 10; j++) ref += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
    if (!(await billingOrdersRepository.referenceExists(ref))) return ref;
  }
  throw new Error('benzersiz sipariş referansı üretilemedi');
}

const planLabel = (plan: string | null) => (plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : '');
const usd = (cents: number, locale: Locale) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(cents / 100);
const date = (d: Date, locale: Locale) => new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(d);

/** Sahip ve yöneticilere, her birinin kendi dilinde e-posta. Gönderilemezse sadece log. */
async function mailManagers(deps: BillingTickDeps, orgId: string, build: (locale: Locale, name: string) => Promise<{ subject: string; html: string; text: string }>): Promise<void> {
  const members = (await membershipsRepository.listForOrg(orgId)).filter((m) => m.role === 'owner' || m.role === 'admin');
  for (const m of members) {
    const user = await usersRepository.findById(m.userId);
    if (!user) continue;
    const locale: Locale = isLocale(user.locale) ? user.locale : 'en';
    try {
      await deps.mailer.send({ to: user.email, ...(await build(locale, user.name)) });
    } catch (err) {
      deps.logger.error({ err, orgId }, 'ödeme e-postası gönderilemedi');
    }
  }
}

/** Otomatik yenilemede ödeme alındı: siparişi veren kullanıcıya makbuz */
async function sendReceipt(deps: BillingTickDeps, order: BillingOrder): Promise<void> {
  try {
    const user = order.userId ? await usersRepository.findById(order.userId) : null;
    const preferred = user?.locale ?? order.locale;
    const locale: Locale = isLocale(preferred) ? preferred : 'en';
    const amount =
      order.transferCurrency === 'TRY'
        ? new Intl.NumberFormat(locale, { style: 'currency', currency: 'TRY' }).format((order.paidCents ?? order.transferAmountMinor ?? 0) / 100)
        : usd(order.paidCents ?? order.totalCents, locale);
    const email = await renderPaymentReceived(locale, {
      name: user?.name ?? order.billingName,
      url: `${deps.env.WEB_URL}/app/billing`,
      plan: planLabel(order.plan),
      until: date(order.periodEnd ?? new Date(), locale),
      amount,
      reference: order.reference,
    });
    await deps.mailer.send({ to: user?.email ?? order.billingEmail, ...email });
  } catch (err) {
    deps.logger.error({ err, orderId: order.id }, 'makbuz e-postası gönderilemedi');
  }
}

async function paid(deps: BillingTickDeps, reference: string, paidMinor: number): Promise<void> {
  const activated = await billingOrdersRepository.activatePaid(reference, paidMinor, { testMode: deps.env.PAYTR_TEST_MODE });
  if (!activated) return;
  await productEventsRepository.record('plan_upgraded', { orgId: activated.organizationId, userId: activated.userId, props: { plan: activated.plan, interval: activated.interval, method: 'card', kind: 'renewal' } });
  await sendReceipt(deps, activated);
}

/**
 * Kayıtlı karttan bir yenileme denemesi. Deneme sayısı ve sonraki deneme zamanı çekimden ÖNCE yazılır: sonuç
 * bildirimle (API) gelse ya da süreç yarıda kalsa da aynı dönem için ikinci çekim ancak planlanan zamanda yapılır.
 */
async function renew(deps: BillingTickDeps, card: CardPaymentProvider, org: Organization, now: Date): Promise<'charged' | 'failed' | 'pending' | 'skipped'> {
  const { env, logger } = deps;
  if (await billingOrdersRepository.pendingRenewal(org.id)) return 'skipped';
  const saved = await billingCardsRepository.findForOrg(org.id);
  const template = (await billingOrdersRepository.listForOrg(org.id, 50)).find((o) => o.status === 'paid');
  if (!saved || !template || !org.plan || !(org.plan in PLANS) || !env.ENCRYPTION_KEY) {
    // Kartsız ya da hiç ödenmemiş abonelik yenilenemez: otomatik yenileme kapanır, dönem sonunda paket biter
    await billingOrgRepository.setAutoRenew(org.id, false);
    logger.warn({ orgId: org.id, card: !!saved, template: !!template }, 'otomatik yenileme yapılamadı, kapatıldı');
    return 'skipped';
  }
  const interval = org.billingInterval ?? template.interval;
  const amounts = orderAmounts(org.plan as PlanCode, interval, template.billingCountry, env.BILLING_VAT_RATE);
  const tl = env.PAYTR_CURRENCY === 'TL';
  // Kur alınamazsa bu turda denenmez (deneme hakkı yenmez), bir sonraki dakikada tekrar
  const rate = tl ? await fetchTcmbUsdRate(deps.fetch ?? fetch).catch((err: unknown) => (logger.warn({ err }, 'TCMB kuru alınamadı, yenileme ertelendi'), null)) : null;
  if (tl && !rate) return 'skipped';

  const periodEnd = org.currentPeriodEnd!;
  const attempts = org.renewalAttempts ?? 0;
  const graceUntil = org.graceUntil ?? new Date(periodEnd.getTime() + RENEWAL_GRACE_HOURS * HOUR_MS);
  const retryDay = RENEWAL_RETRY_DAYS[attempts];
  // Denemeler bitti: sonraki "deneme" ek sürenin sonu (o zamana kadar seçilmez, sonra paket biter)
  const nextAttempt = retryDay !== undefined ? new Date(periodEnd.getTime() + retryDay * DAY_MS) : graceUntil;
  await billingOrgRepository.recordRenewalAttempt(org.id, { renewalAttempts: attempts + 1, nextRenewalAttemptAt: nextAttempt, graceUntil });

  const amountMinor = rate ? Math.round(amounts.totalCents * rate.rate) : amounts.totalCents;
  const order = await billingOrdersRepository.create(org.id, {
    userId: template.userId,
    reference: await newReference(),
    plan: org.plan,
    interval,
    method: 'card',
    kind: 'renewal',
    ...amounts,
    transferCurrency: tl ? 'TRY' : null,
    exchangeRate: rate ? rate.rate : null,
    transferAmountMinor: rate ? amountMinor : null,
    billingType: template.billingType,
    billingName: template.billingName,
    billingEmail: template.billingEmail,
    billingPhone: template.billingPhone,
    billingAddress: template.billingAddress,
    billingCountry: template.billingCountry,
    taxId: template.taxId,
    taxOffice: template.taxOffice,
    locale: template.locale,
    testMode: env.PAYTR_TEST_MODE,
  });
  const tokens = decryptJson<{ utoken: string; ctoken: string }>(
    { ciphertext: saved.ciphertext, iv: saved.iv, authTag: saved.authTag, keyVersion: saved.keyVersion },
    { [env.ENCRYPTION_KEY_VERSION]: env.ENCRYPTION_KEY },
  );
  let result;
  try {
    result = await card.chargeStoredCard({
      reference: order.reference,
      userIp: saved.userIp,
      email: template.billingEmail,
      name: template.billingName,
      address: template.billingAddress,
      phone: template.billingPhone,
      itemName: `Kitisel ${planLabel(org.plan)} (${interval === 'monthly' ? '1 month' : '1 year'})`,
      currency: tl ? 'TL' : 'USD',
      amountMinor,
      okUrl: `${env.WEB_URL}/app/billing`,
      failUrl: `${env.WEB_URL}/app/billing`,
      utoken: tokens.utoken,
      ctoken: tokens.ctoken,
    });
  } catch (err) {
    // Ağ hatası: çekim olup olmadığı bilinmiyor; sipariş bekler, Durum Sorgu ile netleşir
    logger.error({ err, reference: order.reference }, 'otomatik yenileme isteği yanıtsız');
    return 'pending';
  }
  if (result.status === 'success') {
    await paid(deps, order.reference, amountMinor);
    logger.info({ orgId: org.id, reference: order.reference }, 'otomatik yenileme: ödeme alındı');
    return 'charged';
  }
  if (result.status === 'wait_callback') return 'pending';
  await billingOrdersRepository.updateForOrg(org.id, order.id, { status: 'failed', failureCode: 'recurring', failureMessage: result.message });
  // "Ödeme sürüyor" gibi geçici durum: deneme hakkı yenmeden bir saat sonra yeniden
  if (result.tryAgain) await billingOrgRepository.recordRenewalAttempt(org.id, { renewalAttempts: attempts, nextRenewalAttemptAt: new Date(now.getTime() + HOUR_MS), graceUntil });
  logger.info({ orgId: org.id, reference: order.reference, message: result.message, tryAgain: result.tryAgain }, 'otomatik yenileme: ödeme alınamadı');
  return 'failed';
}

/** Bildirimi gelmeyen çekimler: PayTR Durum Sorgu ile netleştirilir */
async function reconcileStale(deps: BillingTickDeps, card: CardPaymentProvider, now: Date): Promise<void> {
  for (const order of await billingOrdersRepository.staleRenewals(new Date(now.getTime() - STALE_RENEWAL_MS))) {
    try {
      const status = await card.paymentStatus(order.reference);
      if (status.status === 'success') await paid(deps, order.reference, status.totalMinor);
      else await billingOrdersRepository.updateForOrg(order.organizationId, order.id, { status: 'failed', failureCode: 'status', failureMessage: status.message });
    } catch (err) {
      deps.logger.warn({ err, reference: order.reference }, 'durum sorgusu yapılamadı');
    }
  }
}

/** Çekim başarısızsa dönem başına bir kez "ödeme alınamadı" e-postası (sonuç worker'da ya da bildirimde netleşmiş olabilir) */
async function notifyFailures(deps: BillingTickDeps, now: Date): Promise<void> {
  for (const org of await billingOrgRepository.inGrace(now)) {
    const periodEnd = org.currentPeriodEnd;
    if (!periodEnd || org.renewalFailureNotifiedFor?.getTime() === periodEnd.getTime()) continue;
    const latest = await billingOrdersRepository.latestRenewal(org.id);
    if (latest?.status !== 'failed') continue;
    await mailManagers(deps, org.id, (locale, name) =>
      renderPaymentFailed(locale, { name, url: `${deps.env.WEB_URL}/app/billing`, plan: planLabel(org.plan), until: date(org.graceUntil!, locale) }),
    );
    await billingOrgRepository.markRenewalFailureNotified(org.id, periodEnd);
  }
}

/**
 * Dakikalık zamanlayıcıda (Bölüm 7.15):
 * - Dönem sonuna 3 gün kala: otomatik yenilemede "kartınızdan çekilecek", değilse "yenileyin" e-postası (dönem başına bir kez).
 * - Otomatik yenileme: dönem sonunda kayıtlı karttan çekim; başarısızsa 1, 3, 5, 7. günde yeniden, bu sürede paket açık.
 * - Bildirimi gelmeyen çekimler Durum Sorgu ile netleşir; başarısızlıkta bir kez e-posta.
 * - Dönemi (ve ek süresi) bitenler "süresi doldu" (haklar denemeye döner).
 */
export async function billingTick(deps: BillingTickDeps, now = new Date()): Promise<BillingTickResult> {
  const out: BillingTickResult = { reminded: 0, lapsed: 0, charged: 0, failed: 0 };
  const card = deps.card && deps.env.PAYTR_RECURRING ? deps.card : null;

  if (card) {
    await reconcileStale(deps, card, now);
    for (const org of await billingOrgRepository.dueForRenewal(now)) {
      try {
        const r = await renew(deps, card, org, now);
        if (r === 'charged') out.charged++;
        else if (r === 'failed') out.failed++;
      } catch (err) {
        deps.logger.error({ err, orgId: org.id }, 'otomatik yenileme hatası');
      }
    }
    await notifyFailures(deps, now);
  }

  out.lapsed = await billingOrgRepository.markLapsed(now);

  for (const org of await billingOrgRepository.dueForReminder(now, new Date(now.getTime() + RENEWAL_REMINDER_DAYS * DAY_MS))) {
    const periodEnd = org.currentPeriodEnd!;
    const auto = !!card && org.autoRenew && !!(await billingCardsRepository.findForOrg(org.id));
    const fresh = (await organizationsRepository.findById(org.id)) ?? org;
    const amount = auto && fresh.plan && fresh.plan in PLANS && fresh.billingInterval
      ? orderAmounts(fresh.plan as PlanCode, fresh.billingInterval, fresh.billingCountry ?? 'XX', deps.env.BILLING_VAT_RATE).totalCents
      : null;
    await mailManagers(deps, org.id, (locale, name) =>
      auto && amount !== null
        ? renderAutoRenewNotice(locale, { name, url: `${deps.env.WEB_URL}/app/billing`, plan: planLabel(org.plan), date: date(periodEnd, locale), amount: usd(amount, locale) })
        : renderRenewalReminder(locale, { name, url: `${deps.env.WEB_URL}/app/billing?plan=${org.plan ?? ''}`, plan: planLabel(org.plan), until: date(periodEnd, locale) }),
    );
    // Gönderilemese de işaretlenir: her dakika tekrar denenip kullanıcıya yağmur gibi e-posta gitmesin
    await billingOrgRepository.markReminded(org.id, periodEnd);
    out.reminded++;
  }
  return out;
}

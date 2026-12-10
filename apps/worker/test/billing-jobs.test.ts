import pino from 'pino';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '@upvine/config/env';
import type { CardPaymentProvider, PaymentStatus, RecurringChargeInput, RecurringChargeResult } from '@upvine/billing';
import { billingCardsRepository, billingOrdersRepository, connectDb, membershipsRepository, organizationsRepository, usersRepository } from '@upvine/db';
import { encryptJson } from '@upvine/publishers';
import { truncateAll } from '@upvine/db/testing';
import { MemoryMailer } from '@upvine/email';
import { billingTick } from '../src/jobs/billing-jobs';

const env = loadEnv({ NODE_ENV: 'test' });
const sequelize = connectDb(env, { database: env.MYSQL_TEST_DATABASE });
const logger = pino({ level: 'silent' });
const DAY = 86_400_000;

beforeEach(() => truncateAll(sequelize));
afterAll(() => sequelize.close());

async function paidOrg(periodEnd: Date) {
  const owner = await usersRepository.create({ email: `o${Math.random()}@x.com`, name: 'Ayşe', passwordHash: null, locale: 'tr' });
  const editor = await usersRepository.create({ email: `e${Math.random()}@x.com`, name: 'Can', passwordHash: null, locale: 'en' });
  const org = await organizationsRepository.create({ name: 'O', slug: `o-${Math.random()}`, defaultLocale: 'tr' });
  await membershipsRepository.create({ orgId: org.id, userId: owner.id, role: 'owner' });
  await membershipsRepository.create({ orgId: org.id, userId: editor.id, role: 'editor' });
  await org.update({ plan: 'growth', planSource: 'paid', planStatus: 'active', currentPeriodEnd: periodEnd });
  return { org, owner };
}

describe('ödenmiş dönem zamanlayıcısı', () => {
  it('dönem sonuna 3 gün kala sahibe bir kez hatırlatma; dönemi biten "süresi doldu"', async () => {
    const now = new Date('2026-10-21T12:00:00Z');
    const soon = await paidOrg(new Date(now.getTime() + 2 * DAY));
    await paidOrg(new Date(now.getTime() + 10 * DAY));
    const lapsed = await paidOrg(new Date(now.getTime() - DAY));
    const mailer = new MemoryMailer();

    expect(await billingTick({ env, mailer, logger }, now)).toEqual({ reminded: 1, lapsed: 1, charged: 0, failed: 0 });
    // Sadece sahip/yönetici, kendi dilinde
    expect(mailer.sent.map((m) => m.to)).toEqual([soon.owner.email]);
    expect(mailer.sent[0]!.subject).toContain('Growth');
    expect(mailer.sent[0]!.text).toContain('/app/billing?plan=growth');
    expect((await organizationsRepository.findById(lapsed.org.id))?.planStatus).toBe('past_due');

    // Aynı dönem için tekrar gönderilmez
    expect(await billingTick({ env, mailer, logger }, new Date(now.getTime() + 60_000))).toEqual({ reminded: 0, lapsed: 0, charged: 0, failed: 0 });
    // Yenilenen dönem (yeni bitiş) için tekrar hatırlatılır
    await soon.org.update({ currentPeriodEnd: new Date(now.getTime() + 2.5 * DAY), renewalRemindedFor: null });
    expect((await billingTick({ env, mailer, logger }, now)).reminded).toBe(1);
  });
});

describe('kartla otomatik yenileme', () => {
  const KEY = Buffer.alloc(32, 9).toString('base64');
  const recEnv = { ...env, PAYTR_RECURRING: true, ENCRYPTION_KEY: KEY, ENCRYPTION_KEY_VERSION: 1, PAYTR_CURRENCY: 'USD' as const, PAYTR_TEST_MODE: true, BILLING_VAT_RATE: 20 };

  /** Sahte PayTR: çekim sonucu sırayla verilir, istekler kaydedilir */
  function fakeCard(results: RecurringChargeResult[], status: PaymentStatus = { status: 'not_paid', message: 'yok' }) {
    const charges: RecurringChargeInput[] = [];
    const card = {
      name: 'paytr',
      testMode: true,
      async chargeStoredCard(input: RecurringChargeInput) {
        charges.push(input);
        return results.shift() ?? { status: 'failed', message: 'Kart limiti yetersiz', tryAgain: false };
      },
      async paymentStatus() {
        return status;
      },
    } as unknown as CardPaymentProvider;
    return { card, charges };
  }

  async function subscribed(periodEnd: Date) {
    const { org, owner } = await paidOrg(periodEnd);
    await org.update({ autoRenew: true, billingInterval: 'monthly', billingCountry: 'TR' });
    await billingCardsRepository.save(org.id, {
      ...encryptJson({ utoken: 'U-1', ctoken: 'C-1' }, KEY, 1),
      last4: '4358', schema: 'VISA', bank: 'Akbank', brand: null, expiryMonth: '12', expiryYear: '30', userIp: '85.1.2.3',
    });
    const first = await billingOrdersRepository.create(org.id, {
      userId: owner.id, reference: `KT${Math.random().toString(36).slice(2, 12).toUpperCase()}`, plan: 'growth', interval: 'monthly', method: 'card', kind: 'checkout',
      netCents: 7900, vatRate: 20, vatCents: 1580, totalCents: 9480, transferCurrency: null, exchangeRate: null, transferAmountMinor: null,
      billingType: 'individual', billingName: 'Ayşe Yılmaz', billingEmail: owner.email, billingPhone: '5320000000', billingAddress: 'Kadıköy', billingCountry: 'TR',
      taxId: null, taxOffice: null, locale: 'tr', testMode: true,
    });
    await billingOrdersRepository.updateForOrg(org.id, first.id, { status: 'paid', paidCents: 9480, paidAt: new Date(periodEnd.getTime() - 30 * DAY) });
    return { org, owner };
  }

  it('dönem sonunda kayıtlı karttan çekilir: dönem uzar, makbuz gider', async () => {
    const end = new Date('2026-11-21T12:00:00Z');
    const { org, owner } = await subscribed(end);
    const { card, charges } = fakeCard([{ status: 'success' }]);
    const mailer = new MemoryMailer();

    // Dönem bitmeden çekim yok
    expect(await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() - 60_000))).toMatchObject({ charged: 0, reminded: 1 });
    mailer.sent.length = 0;
    expect(await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 60_000))).toMatchObject({ charged: 1, failed: 0, lapsed: 0 });
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ utoken: 'U-1', ctoken: 'C-1', amountMinor: 9480, currency: 'USD', userIp: '85.1.2.3', email: owner.email });

    const after = (await organizationsRepository.findById(org.id))!;
    expect(after.currentPeriodEnd!.getTime()).toBeGreaterThan(end.getTime() + 27 * DAY);
    expect(after).toMatchObject({ planStatus: 'active', graceUntil: null, renewalAttempts: 0, autoRenew: true });
    const renewal = await billingOrdersRepository.latestRenewal(org.id);
    expect(renewal).toMatchObject({ status: 'paid', kind: 'renewal', totalCents: 9480 });
    expect(mailer.sent.map((m) => m.to)).toEqual([owner.email]);
    expect(mailer.sent[0]!.text).toContain(renewal!.reference);

    // Aynı dönem ikinci kez çekilmez
    await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 120_000));
    expect(charges).toHaveLength(1);
  });

  it('çekim başarısız: paket 7 gün ek sürede açık, 1-3-5-7. günlerde yeniden denenir, e-posta bir kez; sonra paket biter', async () => {
    const end = new Date('2026-11-21T12:00:00Z');
    const { org, owner } = await subscribed(end);
    const { card, charges } = fakeCard([]);
    const mailer = new MemoryMailer();
    const at = (days: number) => new Date(end.getTime() + days * DAY + 60_000);

    expect(await billingTick({ env: recEnv, mailer, logger, card }, at(0))).toMatchObject({ failed: 1, lapsed: 0 });
    let o = (await organizationsRepository.findById(org.id))!;
    expect(o.planStatus).toBe('active');
    expect(o.graceUntil!.getTime()).toBe(end.getTime() + (7 * 24 + 12) * 3_600_000);
    expect(o.nextRenewalAttemptAt!.getTime()).toBe(end.getTime() + DAY);
    expect(mailer.sent.map((m) => m.to)).toEqual([owner.email]);
    expect(mailer.sent[0]!.text).toContain('/app/billing');

    // Planlanan zamandan önce tekrar denenmez, e-posta tekrar gitmez
    await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 3_600_000));
    expect(charges).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);

    for (const day of [1, 3, 5, 7]) await billingTick({ env: recEnv, mailer, logger, card }, at(day));
    expect(charges).toHaveLength(5);
    expect(mailer.sent).toHaveLength(1);
    // Denemeler bitti: ek süre dolana kadar paket açık, çekim yok
    await billingTick({ env: recEnv, mailer, logger, card }, at(7.4));
    expect(charges).toHaveLength(5);
    expect((await organizationsRepository.findById(org.id))!.planStatus).toBe('active');

    expect((await billingTick({ env: recEnv, mailer, logger, card }, at(7.6))).lapsed).toBe(1);
    o = (await organizationsRepository.findById(org.id))!;
    expect(o.planStatus).toBe('past_due');
    expect(charges).toHaveLength(5);
  });

  it('"tekrar deneyin" yanıtı deneme hakkı yemeden bir saat sonra yeniden denenir', async () => {
    const end = new Date('2026-11-21T12:00:00Z');
    const { org } = await subscribed(end);
    const { card, charges } = fakeCard([{ status: 'failed', message: 'Devam eden işlem', tryAgain: true }, { status: 'success' }]);
    const mailer = new MemoryMailer();
    await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 60_000));
    expect((await organizationsRepository.findById(org.id))!.renewalAttempts).toBe(0);
    expect((await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 62 * 60_000))).charged).toBe(1);
    expect(charges).toHaveLength(2);
  });

  it('sonucu bildirimle gelmeyen çekim Durum Sorgu ile netleşir', async () => {
    const end = new Date('2026-11-21T12:00:00Z');
    const { org } = await subscribed(end);
    const { card, charges } = fakeCard([{ status: 'wait_callback' }], { status: 'success', totalMinor: 9480, currency: 'USD' });
    const mailer = new MemoryMailer();
    expect(await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 60_000))).toMatchObject({ charged: 0, failed: 0 });
    expect((await billingOrdersRepository.latestRenewal(org.id))?.status).toBe('pending');
    // Bekleyen çekim varken yeni çekim yapılmaz; 30 dakika sonra durum sorgulanır
    await billingTick({ env: recEnv, mailer, logger, card }, new Date(end.getTime() + 10 * 60_000));
    expect(charges).toHaveLength(1);
    await billingTick({ env: recEnv, mailer, logger, card }, new Date(Date.now() + 31 * 60_000));
    expect((await billingOrdersRepository.latestRenewal(org.id))?.status).toBe('paid');
    expect((await organizationsRepository.findById(org.id))!.currentPeriodEnd!.getTime()).toBeGreaterThan(end.getTime() + 27 * DAY);
    expect(charges).toHaveLength(1);
  });

  it('otomatik yenilemede hatırlatma "kartınızdan çekilecek" der; kart yoksa yenileme kapanır', async () => {
    const now = new Date('2026-11-18T12:00:00Z');
    const { org } = await subscribed(new Date(now.getTime() + 2 * DAY));
    const { card } = fakeCard([]);
    const mailer = new MemoryMailer();
    expect((await billingTick({ env: recEnv, mailer, logger, card }, now)).reminded).toBe(1);
    expect(mailer.sent[0]!.text).not.toContain('?plan=');
    expect(mailer.sent[0]!.text).toMatch(/94[.,]80/);

    await billingCardsRepository.remove(org.id);
    const { card: card2, charges } = fakeCard([{ status: 'success' }]);
    await billingTick({ env: recEnv, mailer, logger, card: card2 }, new Date(now.getTime() + 2 * DAY + 60_000));
    expect(charges).toHaveLength(0);
    expect((await organizationsRepository.findById(org.id))!).toMatchObject({ autoRenew: false, planStatus: 'past_due' });
  });
});

import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * PayTR (https://dev.paytr.com). İki yol:
 * - iFrame API: tek seferlik ödeme, kart formu PayTR'nin sayfasında (iframe).
 * - Direkt API + Kart Saklama: abonelik. Kart formu bizim sayfamızda durur ama tarayıcıdan doğrudan
 *   `https://www.paytr.com/odeme`'ye gönderilir (kart verisi sunucumuza gelmez); PayTR kartı saklar ve
 *   bildirimde kullanıcı anahtarını (`utoken`) döner. Yenilemede kayıtlı karttan (`utoken` + `ctoken`)
 *   formsuz, 3D'siz tekrarlayan ödeme çekilir (Non-3D ve tekrarlayan ödeme izni PayTR onayıyla açılır).
 * Sonuç tarayıcı dönüşüyle değil, imzalı bildirimle (Bildirim URL'i) kesinleşir. `merchant_key` ve
 * `merchant_salt` hiçbir isteğe eklenmez, sadece imzada.
 */

export interface PaytrConfig {
  merchantId: string;
  merchantKey: string;
  merchantSalt: string;
  /** Ayrı test sunucusu yok: `test_mode=1` canlı mağazada test işlemi yapar */
  testMode: boolean;
}

export interface CardCheckoutInput {
  /** Sipariş referansı (PayTR `merchant_oid`): harf-rakam, en fazla 64 */
  reference: string;
  /** Müşterinin genel IP adresi */
  userIp: string;
  email: string;
  name: string;
  address: string;
  phone: string;
  /** Sepette görünen ürün adı */
  itemName: string;
  /** Tahsil edilecek para birimi (PayTR kodu) */
  currency: 'TL' | 'USD';
  /** Tutar, para biriminin küçük birimiyle (kuruş / sent) */
  amountMinor: number;
  okUrl: string;
  failUrl: string;
  lang: 'tr' | 'en';
}

/** Direkt API ile ilk ödeme + kart saklama: tarayıcının PayTR'ye göndereceği formun gizli alanları */
export interface DirectCheckoutInput extends CardCheckoutInput {
  /** Organizasyonun PayTR kullanıcı anahtarı (önceden kart saklandıysa; yeni kart aynı kullanıcıya eklenir) */
  utoken: string | null;
}

export interface DirectCheckoutForm {
  action: string;
  /** Gizli alanlar; kart alanları (`cc_owner`, `card_number`, `expiry_month`, `expiry_year`, `cvv`) formda kullanıcıdan */
  fields: Record<string, string>;
}

export interface RecurringChargeInput extends Omit<CardCheckoutInput, 'okUrl' | 'failUrl' | 'lang'> {
  utoken: string;
  ctoken: string;
  okUrl: string;
  failUrl: string;
}

/** Kayıtlı karttan çekimin anlık yanıtı; kesin sonuç yine bildirimle gelir */
export type RecurringChargeResult =
  | { status: 'success' }
  | { status: 'wait_callback' }
  | { status: 'failed'; message: string; tryAgain: boolean };

export interface StoredCard {
  ctoken: string;
  last4: string;
  /** VISA, MASTERCARD, AMEX, TROY, OTHER */
  schema: string | null;
  bank: string | null;
  /** Kart programı (Bonus, World...) */
  brand: string | null;
  month: string | null;
  year: string | null;
}

/** Durum Sorgu: siparişin PayTR'deki durumu (`success` = ödendi) */
export type PaymentStatus = { status: 'success'; totalMinor: number; currency: string | null } | { status: 'not_paid'; message: string };

export interface PaymentNotification {
  reference: string;
  status: 'success' | 'failed';
  /** Tahsil edilen tutar (sent); taksitte siparişten yüksek olabilir */
  totalCents: number;
  currency: string | null;
  testMode: boolean;
  failureCode: string | null;
  failureMessage: string | null;
  /** Kart saklandıysa PayTR kullanıcı anahtarı (ilk kartta yeni oluşturulur) */
  utoken: string | null;
}

/** Kart ödemesi sağlayıcısı: ödeme formu açar, imzalı bildirimi doğrular. İleride Stripe/Paddle eklenebilir. */
export interface CardPaymentProvider {
  readonly name: 'paytr';
  readonly testMode: boolean;
  startCheckout(input: CardCheckoutInput): Promise<{ iframeUrl: string }>;
  /** İmza geçersizse null */
  parseNotification(body: Record<string, unknown>): PaymentNotification | null;
  /** Direkt API: ilk ödeme + kart saklama formu (3D Secure) */
  directCheckout(input: DirectCheckoutInput): DirectCheckoutForm;
  /** Kayıtlı karttan tekrarlayan ödeme (formsuz, Non-3D) */
  chargeStoredCard(input: RecurringChargeInput): Promise<RecurringChargeResult>;
  listCards(utoken: string): Promise<StoredCard[]>;
  deleteCard(utoken: string, ctoken: string): Promise<void>;
  paymentStatus(reference: string): Promise<PaymentStatus>;
}

const TOKEN_URL = 'https://www.paytr.com/odeme/api/get-token';
const IFRAME_URL = 'https://www.paytr.com/odeme/guvenli/';
export const PAYTR_DIRECT_URL = 'https://www.paytr.com/odeme';
const CARD_LIST_URL = 'https://www.paytr.com/odeme/capi/list';
const CARD_DELETE_URL = 'https://www.paytr.com/odeme/capi/delete';
const STATUS_URL = 'https://www.paytr.com/odeme/durum-sorgu';

function hmac(cfg: PaytrConfig, data: string): string {
  return createHmac('sha256', cfg.merchantKey).update(data + cfg.merchantSalt).digest('base64');
}

/** iFrame token isteğinin `paytr_token`'ı (alan sırası PayTR dokümanındaki gibi, sonuna salt) */
export function paytrIframeHash(
  cfg: PaytrConfig,
  f: { userIp: string; merchantOid: string; email: string; paymentAmount: number; userBasket: string; noInstallment: 0 | 1; maxInstallment: number; currency: string; testMode: 0 | 1 },
): string {
  return hmac(
    cfg,
    `${cfg.merchantId}${f.userIp}${f.merchantOid}${f.email}${f.paymentAmount}${f.userBasket}${f.noInstallment}${f.maxInstallment}${f.currency}${f.testMode}`,
  );
}

/** Direkt API `paytr_token`'ı (ilk ödeme ve tekrarlayan ödeme aynı): alan sırası PayTR dokümanındaki gibi, sonuna salt */
export function paytrDirectHash(
  cfg: PaytrConfig,
  f: { userIp: string; merchantOid: string; email: string; paymentAmount: string; paymentType: 'card'; installmentCount: string; currency: string; testMode: string; non3d: string },
): string {
  return hmac(cfg, `${cfg.merchantId}${f.userIp}${f.merchantOid}${f.email}${f.paymentAmount}${f.paymentType}${f.installmentCount}${f.currency}${f.testMode}${f.non3d}`);
}

/** Bildirim imzası: base64(HMAC-SHA256(merchant_oid + salt + status + total_amount, key)) */
export function paytrCallbackHash(cfg: PaytrConfig, f: { merchantOid: string; status: string; totalAmount: string }): string {
  return createHmac('sha256', cfg.merchantKey).update(`${f.merchantOid}${cfg.merchantSalt}${f.status}${f.totalAmount}`).digest('base64');
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** PayTR alan sınırları (aşan değer token isteğini reddettirir) */
const clip = (v: string, max: number) => v.slice(0, max);

/** Direkt API tutarı ondalıklı metin (`100.99`), iFrame'deki gibi kuruş değil */
const decimalAmount = (minor: number) => (minor / 100).toFixed(2);

/** Direkt API ortak alanları (ilk ödeme ve tekrarlayan ödeme) */
function directFields(cfg: PaytrConfig, input: CardCheckoutInput | RecurringChargeInput, non3d: '0' | '1'): Record<string, string> {
  const testMode = cfg.testMode ? '1' : '0';
  const paymentAmount = decimalAmount(input.amountMinor);
  const installmentCount = '0';
  const email = input.email;
  return {
    merchant_id: cfg.merchantId,
    user_ip: input.userIp,
    merchant_oid: input.reference,
    email,
    payment_type: 'card',
    payment_amount: paymentAmount,
    currency: input.currency,
    test_mode: testMode,
    non_3d: non3d,
    installment_count: installmentCount,
    merchant_ok_url: input.okUrl,
    merchant_fail_url: input.failUrl,
    user_name: clip(input.name, 60),
    user_address: clip(input.address, 400),
    user_phone: clip(input.phone, 20),
    // Direkt API'de sepet düz JSON (iFrame'de base64)
    user_basket: JSON.stringify([[input.itemName, paymentAmount, 1]]),
    debug_on: cfg.testMode ? '1' : '0',
    paytr_token: paytrDirectHash(cfg, {
      userIp: input.userIp,
      merchantOid: input.reference,
      email,
      paymentAmount,
      paymentType: 'card',
      installmentCount,
      currency: input.currency,
      testMode,
      non3d,
    }),
  };
}

async function postForm(fetchImpl: typeof fetch, url: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetchImpl(url, { method: 'POST', body: new URLSearchParams(fields), signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`PayTR yanıtı okunamadı (HTTP ${res.status})`);
  }
}

/** Kart listesi yanıtı dizi ya da tek nesne olabilir (dokümanda örnek yok); hata `status: error` */
export function parseCardList(data: unknown): StoredCard[] {
  if (data && typeof data === 'object' && !Array.isArray(data) && (data as { status?: unknown }).status === 'error') {
    throw new Error(`PayTR kart listesi: ${str((data as { err_msg?: unknown }).err_msg)}`);
  }
  const rows: unknown[] = Array.isArray(data) ? data : data && typeof data === 'object' && 'ctoken' in data ? [data] : [];
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { ctoken?: unknown }).ctoken === 'string')
    .map((r) => ({
      ctoken: str(r.ctoken),
      last4: str(r.last_4).slice(-4),
      schema: str(r.schema) || null,
      bank: str(r.c_bank) || null,
      brand: str(r.c_brand) || null,
      month: str(r.month) || null,
      year: str(r.year) || null,
    }));
}

export function createPaytrProvider(cfg: PaytrConfig, fetchImpl: typeof fetch = fetch): CardPaymentProvider {
  return {
    name: 'paytr',
    testMode: cfg.testMode,

    async startCheckout(input) {
      const currency = input.currency;
      const testMode: 0 | 1 = cfg.testMode ? 1 : 0;
      // Sepet: [ürün adı, birim fiyat, adet] dizisi, base64 JSON
      const userBasket = Buffer.from(JSON.stringify([[input.itemName, (input.amountMinor / 100).toFixed(2), 1]])).toString('base64');
      const fields = {
        userIp: input.userIp,
        merchantOid: input.reference,
        email: input.email,
        paymentAmount: input.amountMinor,
        userBasket,
        // Abonelik ücreti tek çekim (taksit yok)
        noInstallment: 1 as const,
        maxInstallment: 0,
        currency,
        testMode,
      };
      const body = new URLSearchParams({
        merchant_id: cfg.merchantId,
        user_ip: fields.userIp,
        merchant_oid: fields.merchantOid,
        email: fields.email,
        payment_amount: String(fields.paymentAmount),
        paytr_token: paytrIframeHash(cfg, fields),
        user_basket: userBasket,
        debug_on: cfg.testMode ? '1' : '0',
        no_installment: String(fields.noInstallment),
        max_installment: String(fields.maxInstallment),
        user_name: clip(input.name, 60),
        user_address: clip(input.address, 400),
        user_phone: clip(input.phone, 20),
        merchant_ok_url: input.okUrl,
        merchant_fail_url: input.failUrl,
        timeout_limit: '30',
        currency,
        test_mode: String(testMode),
        lang: input.lang,
      });
      const res = await fetchImpl(TOKEN_URL, { method: 'POST', body, signal: AbortSignal.timeout(20_000) });
      const data = (await res.json().catch(() => ({}))) as { status?: string; token?: string; reason?: string };
      if (data.status !== 'success' || !data.token) throw new Error(`PayTR token alınamadı: ${data.reason ?? `HTTP ${res.status}`}`);
      return { iframeUrl: `${IFRAME_URL}${data.token}` };
    },

    parseNotification(body) {
      const merchantOid = str(body.merchant_oid);
      const status = str(body.status);
      const totalAmount = str(body.total_amount);
      const hash = str(body.hash);
      if (!merchantOid || !hash || (status !== 'success' && status !== 'failed') || !/^\d+$/.test(totalAmount)) return null;
      if (!safeEqual(paytrCallbackHash(cfg, { merchantOid, status, totalAmount }), hash)) return null;
      return {
        reference: merchantOid,
        status,
        totalCents: Number(totalAmount),
        currency: str(body.currency) || null,
        testMode: str(body.test_mode) === '1',
        failureCode: str(body.failed_reason_code) || null,
        failureMessage: str(body.failed_reason_msg).slice(0, 500) || null,
        utoken: str(body.utoken) || null,
      };
    },

    directCheckout(input) {
      const fields = {
        ...directFields(cfg, input, '0'),
        client_lang: input.lang,
        // Abonelik: kart her zaman saklanır (kullanıcı otomatik yenilemeyi seçtiğinde bu yol kullanılır)
        store_card: '1',
        ...(input.utoken ? { utoken: input.utoken } : {}),
      };
      return { action: PAYTR_DIRECT_URL, fields };
    },

    async chargeStoredCard(input) {
      const data = await postForm(fetchImpl, PAYTR_DIRECT_URL, {
        ...directFields(cfg, input, '1'),
        utoken: input.utoken,
        ctoken: input.ctoken,
        recurring_payment: '1',
      });
      const status = str(data.status);
      if (status === 'success') return { status: 'success' };
      if (status === 'wait_callback') return { status: 'wait_callback' };
      return { status: 'failed', message: (str(data.msg) || str(data.reason) || 'failed').slice(0, 500), tryAgain: data.try_again === true || data.try_again === 'true' };
    },

    async listCards(utoken) {
      const data = await postForm(fetchImpl, CARD_LIST_URL, { merchant_id: cfg.merchantId, utoken, paytr_token: hmac(cfg, utoken) });
      return parseCardList(data);
    },

    async deleteCard(utoken, ctoken) {
      const data = await postForm(fetchImpl, CARD_DELETE_URL, { merchant_id: cfg.merchantId, utoken, ctoken, paytr_token: hmac(cfg, `${ctoken}${utoken}`) });
      if (str(data.status) !== 'success') throw new Error(`PayTR kart silme: ${str(data.err_msg) || 'error'}`);
    },

    async paymentStatus(reference) {
      const data = await postForm(fetchImpl, STATUS_URL, {
        merchant_id: cfg.merchantId,
        merchant_oid: reference,
        paytr_token: hmac(cfg, `${cfg.merchantId}${reference}`),
      });
      if (str(data.status) !== 'success') return { status: 'not_paid', message: (str(data.err_msg) || 'not found').slice(0, 500) };
      // payment_total ondalıklı tutar (ör. 39.00)
      const total = Number(str(data.payment_total) || String(data.payment_total ?? ''));
      return { status: 'success', totalMinor: Number.isFinite(total) ? Math.round(total * 100) : 0, currency: str(data.currency) || null };
    },
  };
}

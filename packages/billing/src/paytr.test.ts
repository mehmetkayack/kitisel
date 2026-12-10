import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPaytrProvider, parseCardList, paytrCallbackHash, paytrDirectHash, paytrIframeHash, parseTcmbUsdRate } from './index';

const cfg = { merchantId: '123456', merchantKey: 'KEY', merchantSalt: 'SALT', testMode: true };

describe('PayTR', () => {
  it('iFrame imzası: alanlar dokümandaki sırayla + salt, merchant_key ile HMAC-SHA256, base64', () => {
    const f = { userIp: '85.1.2.3', merchantOid: 'KT1', email: 'a@b.com', paymentAmount: 9480, userBasket: 'W10=', noInstallment: 1 as const, maxInstallment: 0, currency: 'USD', testMode: 1 as const };
    const expected = createHmac('sha256', 'KEY').update('12345685.1.2.3KT1a@b.com9480W10=10USD1SALT').digest('base64');
    expect(paytrIframeHash(cfg, f)).toBe(expected);
  });

  it('token isteği: anahtar ve salt gövdede yok, tutar sent, sepet base64; iframe adresi döner', async () => {
    let sent: URLSearchParams | null = null;
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = init?.body as URLSearchParams;
      return new Response(JSON.stringify({ status: 'success', token: 'tok123' }));
    }) as typeof fetch;
    const provider = createPaytrProvider(cfg, fetchImpl);
    const out = await provider.startCheckout({
      reference: 'KTABC', userIp: '85.1.2.3', email: 'a@b.com', name: 'Ayşe', address: 'İstanbul', phone: '5551112233',
      itemName: 'Kitisel Growth', currency: 'USD', amountMinor: 9480, okUrl: 'https://x/ok', failUrl: 'https://x/fail', lang: 'tr',
    });
    expect(out.iframeUrl).toBe('https://www.paytr.com/odeme/guvenli/tok123');
    const body = sent as unknown as URLSearchParams;
    expect(body.get('payment_amount')).toBe('9480');
    expect(body.get('currency')).toBe('USD');
    expect(body.get('test_mode')).toBe('1');
    expect(JSON.parse(Buffer.from(body.get('user_basket')!, 'base64').toString())).toEqual([['Kitisel Growth', '94.80', 1]]);
    expect(body.toString()).not.toContain('KEY');
    expect(body.toString()).not.toContain('SALT');
  });

  it('token reddedilirse sebep hataya yazılır', async () => {
    const provider = createPaytrProvider(cfg, (async () => new Response(JSON.stringify({ status: 'failed', reason: 'Zorunlu alan degeri gecersiz: user_ip' }))) as typeof fetch);
    await expect(provider.startCheckout({ reference: 'K', userIp: '', email: 'a@b.com', name: 'A', address: 'B', phone: '1', itemName: 'X', currency: 'TL', amountMinor: 1, okUrl: 'o', failUrl: 'f', lang: 'en' })).rejects.toThrow(/user_ip/);
  });

  it('bildirim: doğru imza kabul, yanlış imza ve eksik alan reddedilir', () => {
    const provider = createPaytrProvider(cfg);
    const hash = paytrCallbackHash(cfg, { merchantOid: 'KTABC', status: 'success', totalAmount: '9480' });
    expect(provider.parseNotification({ merchant_oid: 'KTABC', status: 'success', total_amount: '9480', hash, currency: 'USD', test_mode: '1' })).toEqual({
      reference: 'KTABC', status: 'success', totalCents: 9480, currency: 'USD', testMode: true, failureCode: null, failureMessage: null, utoken: null,
    });
    // Kart saklanan ödemede PayTR kullanıcı anahtarı döner
    expect(provider.parseNotification({ merchant_oid: 'KTABC', status: 'success', total_amount: '9480', hash, utoken: 'U1' })?.utoken).toBe('U1');
    expect(provider.parseNotification({ merchant_oid: 'KTABC', status: 'success', total_amount: '9481', hash })).toBeNull();
    expect(provider.parseNotification({ merchant_oid: 'KTABC', status: 'success', total_amount: '9480' })).toBeNull();
  });
});

describe('PayTR Direkt API ve kayıtlı kart', () => {
  const input = {
    reference: 'KTABC', userIp: '85.1.2.3', email: 'a@b.com', name: 'Ayşe', address: 'İstanbul', phone: '5551112233',
    itemName: 'Kitisel Growth', currency: 'TL' as const, amountMinor: 379200, okUrl: 'https://x/ok', failUrl: 'https://x/fail', lang: 'tr' as const,
  };

  it('Direkt API imzası: merchant_id + ip + oid + e-posta + tutar + tür + taksit + para birimi + test + non_3d + salt', () => {
    const expected = createHmac('sha256', 'KEY').update('12345685.1.2.3KT1a@b.com3792.00card0TL10SALT').digest('base64');
    expect(paytrDirectHash(cfg, { userIp: '85.1.2.3', merchantOid: 'KT1', email: 'a@b.com', paymentAmount: '3792.00', paymentType: 'card', installmentCount: '0', currency: 'TL', testMode: '1', non3d: '0' })).toBe(expected);
  });

  it('ilk ödeme formu: tutar ondalıklı, kart saklanır, önceki utoken eklenir; anahtar ve salt formda yok', () => {
    const provider = createPaytrProvider(cfg);
    const form = provider.directCheckout({ ...input, utoken: 'U1' });
    expect(form.action).toBe('https://www.paytr.com/odeme');
    expect(form.fields).toMatchObject({ payment_amount: '3792.00', payment_type: 'card', non_3d: '0', store_card: '1', utoken: 'U1', installment_count: '0', currency: 'TL', client_lang: 'tr' });
    expect(JSON.parse(form.fields.user_basket!)).toEqual([['Kitisel Growth', '3792.00', 1]]);
    expect(form.fields.paytr_token).toBe(
      paytrDirectHash(cfg, { userIp: '85.1.2.3', merchantOid: 'KTABC', email: 'a@b.com', paymentAmount: '3792.00', paymentType: 'card', installmentCount: '0', currency: 'TL', testMode: '1', non3d: '0' }),
    );
    expect(JSON.stringify(form)).not.toContain('KEY');
    expect(JSON.stringify(form)).not.toContain('SALT');
    expect(provider.directCheckout({ ...input, utoken: null }).fields.utoken).toBeUndefined();
  });

  it('kayıtlı karttan tekrarlayan ödeme: non_3d=1, recurring_payment=1, utoken+ctoken; yanıtlar ayrıştırılır', async () => {
    let body: URLSearchParams | null = null;
    let reply: unknown = { status: 'success', msg: 'Ödeme Başarılı.' };
    const provider = createPaytrProvider(cfg, (async (_u: string | URL | Request, init?: RequestInit) => {
      body = init?.body as URLSearchParams;
      return new Response(JSON.stringify(reply));
    }) as typeof fetch);
    const charge = () => provider.chargeStoredCard({ ...input, utoken: 'U1', ctoken: 'C1' });
    expect(await charge()).toEqual({ status: 'success' });
    const sent = body as unknown as URLSearchParams;
    expect(Object.fromEntries(sent)).toMatchObject({ non_3d: '1', recurring_payment: '1', utoken: 'U1', ctoken: 'C1', payment_amount: '3792.00' });
    expect(sent.get('card_number')).toBeNull();
    reply = { status: 'wait_callback' };
    expect(await charge()).toEqual({ status: 'wait_callback' });
    reply = { status: 'failed', msg: 'Kart kapalı', try_again: false };
    expect(await charge()).toEqual({ status: 'failed', message: 'Kart kapalı', tryAgain: false });
    reply = { status: 'failed', msg: 'Devam eden işlem var', try_again: true };
    expect((await charge()).status === 'failed' && (await charge())).toMatchObject({ tryAgain: true });
  });

  it('kart listesi (dizi ya da tek nesne), silme ve durum sorgusu imzaları', async () => {
    expect(parseCardList([{ ctoken: 'C1', last_4: '4358', schema: 'VISA', c_bank: 'Akbank', c_brand: 'axess', month: '12', year: '30' }])).toEqual([
      { ctoken: 'C1', last4: '4358', schema: 'VISA', bank: 'Akbank', brand: 'axess', month: '12', year: '30' },
    ]);
    expect(parseCardList({ ctoken: 'C2', last_4: '5403' })).toHaveLength(1);
    expect(parseCardList({})).toEqual([]);
    expect(() => parseCardList({ status: 'error', err_msg: 'utoken hatali' })).toThrow(/utoken hatali/);

    const calls: { url: string; body: Record<string, string> }[] = [];
    const provider = createPaytrProvider(cfg, (async (u: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(u), body: Object.fromEntries(init?.body as URLSearchParams) });
      if (String(u).endsWith('/durum-sorgu')) return new Response(JSON.stringify({ status: 'success', payment_total: '3792.00', currency: 'TL' }));
      if (String(u).endsWith('/capi/delete')) return new Response(JSON.stringify({ status: 'success' }));
      return new Response(JSON.stringify([{ ctoken: 'C1', last_4: '4358' }]));
    }) as typeof fetch);
    await provider.listCards('U1');
    await provider.deleteCard('U1', 'C1');
    expect(await provider.paymentStatus('KTABC')).toEqual({ status: 'success', totalMinor: 379200, currency: 'TL' });
    const sign = (data: string) => createHmac('sha256', 'KEY').update(data + 'SALT').digest('base64');
    expect(calls[0]).toEqual({ url: 'https://www.paytr.com/odeme/capi/list', body: { merchant_id: '123456', utoken: 'U1', paytr_token: sign('U1') } });
    expect(calls[1]!.body.paytr_token).toBe(sign('C1U1'));
    expect(calls[2]!.body.paytr_token).toBe(sign('123456KTABC'));
  });
});

describe('TCMB kuru', () => {
  it('USD döviz satış ve bülten tarihi okunur', () => {
    const xml = '<Tarih_Date Tarih="21.10.2026" Date="10/21/2026"><Currency CrossOrder="0" Kod="USD" CurrencyCode="USD"><ForexBuying>49.5123</ForexBuying><ForexSelling>49.6015</ForexSelling></Currency><Currency Kod="EUR" CurrencyCode="EUR"><ForexSelling>57.1</ForexSelling></Currency></Tarih_Date>';
    expect(parseTcmbUsdRate(xml)).toEqual({ rate: 49.6015, date: '21.10.2026' });
    expect(parseTcmbUsdRate('<x/>')).toBeNull();
  });
});

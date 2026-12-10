import { describe, expect, it } from 'vitest';
import { bucketOf, findOpportunities, siteCtrCurve, stems, topicFromUrl } from './opportunities';
import type { OpportunityInput, PageRow, PairRow } from './opportunities';

const P = (path: string) => `https://site.example${path}`;
const pair = (path: string, query: string, impressions: number, position: number, ctr: number): PairRow => ({ page: P(path), query, impressions, position, clicks: Math.round(impressions * ctr) });
const page = (path: string, clicks: number, impressions = clicks * 20, position = 5): PageRow => ({ page: P(path), clicks, impressions, position });

/** Sitenin kendi eğrisi için yeterli örnek: her kovada 5 sorgu, tipik CTR'larla */
function curveRows(): PairRow[] {
  const typical: [number, number][] = [
    [1, 0.3],
    [2, 0.16],
    [3, 0.1],
    [4.5, 0.06],
    [8, 0.03],
  ];
  return typical.flatMap(([position, ctr], i) => Array.from({ length: 5 }, (_, j) => pair(`/curve-${i}-${j}`, `egri sorgu ${i} ${j}`, 200, position, ctr)));
}

function input(over: Partial<OpportunityInput> = {}): OpportunityInput {
  return {
    current: curveRows(),
    previous: [],
    pagesCurrent: [],
    pagesPrevious: [],
    pagesLastYear: null,
    pagesLastYearPrevious: null,
    siteImpressions: 50_000,
    brandTerms: ['Gülüş'],
    pageTopics: new Map(),
    ...over,
  };
}

const ofType = (res: ReturnType<typeof findOpportunities>, type: string) => res.cards.filter((c) => c.type === type);

describe('CTR eğrisi', () => {
  it('sıra kovaları; kovada yeterli örnek yoksa genel eğri', () => {
    expect([1.2, 1.5, 3.4, 4, 5.6, 10.4, 10.6, 0].map(bucketOf)).toEqual(['1', '2', '3', '4-5', '6-10', '6-10', null, null]);
    const curve = siteCtrCurve([...curveRows().filter((r) => !r.query.startsWith('egri sorgu 0')), pair('/x', 'tek', 200, 1, 0.5)]);
    expect(curve.own).toEqual({ '1': false, '2': true, '3': true, '4-5': true, '6-10': true });
    expect(curve.ctr['3']).toBeCloseTo(0.1, 2);
    expect(curve.ctr['1']).toBe(0.28);
  });
});

describe('fırsat motoru', () => {
  it('veri azsa "yeterli veri yok", kart üretmez', () => {
    expect(findOpportunities(input({ siteImpressions: 80 }))).toMatchObject({ status: 'insufficient_data', cards: [] });
    expect(findOpportunities(input({ current: [] }))).toMatchObject({ status: 'insufficient_data' });
  });

  it('A) neredeyse kazanılmış: 4–20. sıra, yeterli gösterim; sayfa başına tek kart, kazanç 3. sıranın CTR\'ıyla', () => {
    const res = findOpportunities(
      input({
        current: [
          ...curveRows(),
          pair('/implant', 'implant fiyatları', 1000, 7, 0.02),
          pair('/implant', 'implant tedavisi', 400, 12, 0.01),
          pair('/implant', 'implant az', 50, 8, 0), // eşik altı (büyük site: 100)
          pair('/implant', 'gülüş implant', 500, 6, 0.01), // marka
          pair('/zirkon', 'zirkon kaplama', 300, 25, 0), // 20'den geride
        ],
      }),
    );
    const cards = ofType(res, 'striking_distance');
    const implant = cards.find((c) => c.page === P('/implant'))!;
    expect(implant.query).toBe('implant fiyatları');
    expect((implant.data.queries as { query: string }[]).map((q) => q.query)).toEqual(['implant fiyatları', 'implant tedavisi']);
    // (1000 × (0,10 − 0,02) + 400 × (0,10 − 0,01)) × 30/28 ≈ 124
    expect(implant.estimatedClicks).toBe(124);
    expect(implant.effort).toBe(2);
    expect(implant.score).toBeCloseTo((implant.estimatedClicks * implant.confidence) / 2, 0);
    expect(cards.some((c) => c.page === P('/zirkon'))).toBe(false);
  });

  it('A) küçük sitede gösterim eşiği 30', () => {
    const current = [...curveRows(), pair('/kucuk', 'küçük sorgu', 40, 9, 0)];
    expect(ofType(findOpportunities(input({ current, siteImpressions: 5_000 })), 'striking_distance').some((c) => c.page === P('/kucuk'))).toBe(true);
    expect(ofType(findOpportunities(input({ current, siteImpressions: 50_000 })), 'striking_distance').some((c) => c.page === P('/kucuk'))).toBe(false);
  });

  it('B) düşük CTR: ilk 10\'da, CTR sitenin o kovadaki medyanının yarısından az', () => {
    const res = findOpportunities(
      input({
        current: [
          ...curveRows(),
          pair('/beyazlatma', 'diş beyazlatma', 2000, 2, 0.04), // beklenen 0,16 → yarısı 0,08
          pair('/kanal', 'kanal tedavisi', 2000, 2, 0.12), // yarısından yüksek
        ],
      }),
    );
    const cards = ofType(res, 'low_ctr');
    expect(cards.map((c) => c.page)).toEqual([P('/beyazlatma')]);
    expect(cards[0]!.data.queries).toEqual([{ query: 'diş beyazlatma', impressions: 2000, position: 2, ctr: 0.04, expectedCtr: 0.16, ownCurve: true }]);
    expect(cards[0]!.effort).toBe(1);
  });

  it('C) düşen sayfa: ≥ %30 düşüş, önceki ≥ 20 tıklama; kaybedilen sorgular listelenir', () => {
    const res = findOpportunities(
      input({
        pagesPrevious: [page('/eski', 100), page('/az', 15), page('/hafif', 100)],
        pagesCurrent: [page('/eski', 60), page('/az', 2), page('/hafif', 80)],
        previous: [pair('/eski', 'eski yazı', 1000, 3, 0.08), pair('/eski', 'kaybolan', 200, 5, 0.1)],
        current: [...curveRows(), pair('/eski', 'eski yazı', 1000, 6, 0.05)],
      }),
    );
    const cards = ofType(res, 'decay');
    expect(cards.map((c) => c.page)).toEqual([P('/eski')]);
    expect(cards[0]!.data).toMatchObject({ clicks: 60, previousClicks: 100, change: -0.4, seasonal: false, lastYearChange: null });
    expect(cards[0]!.data.queries).toEqual([
      { query: 'eski yazı', clicksLost: 30, previousPosition: 3, position: 6 },
      { query: 'kaybolan', clicksLost: 20, previousPosition: 5, position: null },
    ]);
    expect(cards[0]!.estimatedClicks).toBe(43); // 40 × 30/28
  });

  it('C) geçen yıl aynı dönemde de düştüyse "mevsimsel olabilir", güven yarıya iner', () => {
    const base = { pagesPrevious: [page('/kayak', 200)], pagesCurrent: [page('/kayak', 50)] };
    const plain = ofType(findOpportunities(input(base)), 'decay')[0]!;
    const seasonal = ofType(findOpportunities(input({ ...base, pagesLastYearPrevious: [page('/kayak', 180)], pagesLastYear: [page('/kayak', 40)] })), 'decay')[0]!;
    expect(seasonal.data).toMatchObject({ seasonal: true, lastYearChange: -0.78 });
    expect(seasonal.confidence).toBeCloseTo(plain.confidence / 2, 2);
    const notSeasonal = ofType(findOpportunities(input({ ...base, pagesLastYearPrevious: [page('/kayak', 180)], pagesLastYear: [page('/kayak', 170)] })), 'decay')[0]!;
    expect(notSeasonal.data).toMatchObject({ seasonal: false, lastYearChange: -0.06 });
  });

  it('D) kanibalizasyon: aynı sorguda 2+ sayfa, ikincinin payı ≥ %20, toplam ≥ 50; marka sorgusu hariç', () => {
    const res = findOpportunities(
      input({
        current: [
          ...curveRows(),
          pair('/implant', 'implant fiyatları', 300, 8, 0.02),
          pair('/blog/implant-fiyat', 'implant fiyatları', 200, 11, 0.01),
          pair('/a', 'tek baskın', 900, 5, 0.05),
          pair('/b', 'tek baskın', 100, 9, 0.01), // ikincinin payı %10
          pair('/c', 'gülüş klinik', 300, 2, 0.1),
          pair('/d', 'gülüş klinik', 300, 3, 0.1), // marka
        ],
      }),
    );
    const cards = ofType(res, 'cannibalization');
    expect(cards.map((c) => c.query)).toEqual(['implant fiyatları']);
    expect(cards[0]!.data.pages).toEqual([
      { page: P('/implant'), impressions: 300, clicks: 6, share: 0.6, position: 8 },
      { page: P('/blog/implant-fiyat'), impressions: 200, clicks: 2, share: 0.4, position: 11 },
    ]);
    expect(cards[0]!.effort).toBe(5);
  });

  it('E) içerik boşluğu: 15\'ten geride, hiçbir sayfanın konusu değil; benzer sorgular tek kümede', () => {
    const res = findOpportunities(
      input({
        current: [
          ...curveRows(),
          pair('/', 'diş eti çekilmesi tedavisi', 40, 28, 0),
          pair('/', 'diş eti çekilmesi', 30, 31, 0),
          pair('/blog', 'implant fiyatları 2026', 80, 22, 0), // /implant-fiyatlari sayfasının konusu
          pair('/', 'yakın sorgu', 30, 9, 0.01), // 15'ten önde
        ],
        pageTopics: new Map([[P('/implant-fiyatlari'), 'İmplant Fiyatları 2026']]),
      }),
    );
    const cards = ofType(res, 'content_gap');
    expect(cards).toHaveLength(1);
    expect(cards[0]!.page).toBeNull();
    expect(cards[0]!.query).toBe('diş eti çekilmesi tedavisi');
    expect((cards[0]!.data.queries as { query: string }[]).map((q) => q.query)).toEqual(['diş eti çekilmesi tedavisi', 'diş eti çekilmesi']);
    expect(cards[0]!.data.impressions).toBe(70);
  });

  it('kartlar öncelik skoruna göre; aynı girdi aynı sonuç', () => {
    const data = input({
      current: [...curveRows(), pair('/beyazlatma', 'diş beyazlatma', 2000, 2, 0.04), pair('/implant', 'implant fiyatları', 1000, 7, 0.02)],
    });
    const res = findOpportunities(data);
    const scores = res.cards.map((c) => c.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(findOpportunities(data)).toEqual(res);
    for (const c of res.cards) expect(c.confidence).toBeGreaterThanOrEqual(0.5);
  });
});

describe('metin yardımcıları', () => {
  it('Türkçe ekler kabaca kök; adresten konu', () => {
    expect(stems('İmplantı ve implant fiyatları için')).toEqual(['impla', 'fiyat']);
    expect(topicFromUrl('https://site.example/blog/implant-fiyatlari/')).toBe('implant fiyatlari');
    expect(topicFromUrl('https://site.example/')).toBe('');
  });
});

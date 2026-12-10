/**
 * Fırsat motoru (docs/kitisel-gelistirme-plani.md 1.2): Search Console verisinden önceliklendirilmiş aksiyon kartları.
 * Saf hesap: veritabanı ve yapay zekâ yok, aynı girdi aynı kartları üretir. Dönemler 28 gündür, kazanç aylığa
 * (30 gün) çevrilir. CTR beklentisi sektör eğrisi değil, sitenin kendi verisinden (sıra kovası başına medyan).
 */

export type OpportunityType = 'striking_distance' | 'low_ctr' | 'decay' | 'cannibalization' | 'content_gap';

/** Sayfa + sorgu toplamı (dönem içinde) */
export interface PairRow {
  page: string;
  query: string;
  clicks: number;
  impressions: number;
  /** Gösterimle ağırlıklı ortalama sıra */
  position: number;
}

/** Sayfa toplamı (anonim sorgular dahil) */
export interface PageRow {
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}

export interface OpportunityInput {
  /** Son 28 gün ve önceki 28 gün, sayfa + sorgu */
  current: PairRow[];
  previous: PairRow[];
  /** Son 28 gün ve önceki 28 gün, sayfa toplamı */
  pagesCurrent: PageRow[];
  pagesPrevious: PageRow[];
  /** Geçen yılın aynı iki dönemi (364 gün önce, haftanın günleri aynı); veri yoksa null */
  pagesLastYear: PageRow[] | null;
  pagesLastYearPrevious: PageRow[] | null;
  /** Son 28 günde sitenin toplam gösterimi (anonim sorgular dahil) */
  siteImpressions: number;
  /** Marka sorgularını ayıklamak için: marka adı, alan adı kökü */
  brandTerms: string[];
  /** Sayfa adresi → başlık + H1 (bilinen sayfalar). Bilinmeyen sayfada adresin son parçası kullanılır. */
  pageTopics: Map<string, string>;
}

/** Tüm eşikler tek yerde (ayarlanabilir sabitler) */
export const OPPORTUNITY_THRESHOLDS = {
  /** Bu kadar gösterimin altındaki site için "yeterli veri yok" */
  minSiteImpressions: 100,
  /** Bunun altındaki siteler "küçük": gösterim eşikleri düşer */
  smallSiteImpressions: 10_000,
  striking: { minPosition: 4, maxPosition: 20, minImpressions: 100, minImpressionsSmall: 30, targetPosition: 3 },
  lowCtr: { maxPosition: 10, minImpressions: 100, minImpressionsSmall: 30, ratio: 0.5 },
  decay: { minDrop: 0.3, minPreviousClicks: 20, seasonalMinPreviousClicks: 10 },
  cannibalization: { minPages: 2, minSecondShare: 0.2, minImpressions: 50 },
  contentGap: { minPosition: 15, minQueryImpressions: 10, minQueryImpressionsSmall: 5, minClusterImpressions: 50, minClusterImpressionsSmall: 20, similarity: 0.5 },
  /** CTR eğrisinde bir kovanın sitenin kendi medyanını kullanması için en az örnek ve örnek başına gösterim */
  curve: { minSamples: 5, minImpressions: 10 },
  /** Kartta gösterilen en fazla sorgu/sayfa */
  maxListed: 5,
  /** Ayda bundan az tıklama getirecek kart gösterilmez */
  minMonthlyGain: 1,
} as const;

/** Tahmini efor (1 = başlık değişikliği … 5 = birleştirme) */
export const OPPORTUNITY_EFFORT: Record<OpportunityType, number> = {
  low_ctr: 1,
  striking_distance: 2,
  decay: 3,
  content_gap: 4,
  cannibalization: 5,
};

export type CtrBucket = '1' | '2' | '3' | '4-5' | '6-10';
const BUCKETS: CtrBucket[] = ['1', '2', '3', '4-5', '6-10'];
/** Site verisi yetmediğinde kullanılan genel eğri (organik sonuçlarda tipik değerler) */
const FALLBACK_CTR: Record<CtrBucket, number> = { '1': 0.28, '2': 0.15, '3': 0.1, '4-5': 0.06, '6-10': 0.025 };
const MONTH = 30 / 28;

export interface CtrCurve {
  ctr: Record<CtrBucket, number>;
  /** Kova sitenin kendi verisinden mi (yoksa genel eğri) */
  own: Record<CtrBucket, boolean>;
}

export interface OpportunityCard {
  type: OpportunityType;
  /** Aynı fırsatı sonraki hesapta tanımak için (tür içinde tekil) */
  key: string;
  page: string | null;
  query: string | null;
  /** Tahmini ek tıklama / ay */
  estimatedClicks: number;
  effort: number;
  /** 0,5–1: veri hacmine göre güven */
  confidence: number;
  score: number;
  /** Kanıt ve eşikler ("Neden bunu görüyorum?") */
  data: Record<string, unknown>;
}

export interface OpportunityResult {
  status: 'ok' | 'insufficient_data';
  cards: OpportunityCard[];
  curve: CtrCurve;
}

type Thresholds = typeof OPPORTUNITY_THRESHOLDS;

const round = (n: number, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};
const ctrOf = (r: { clicks: number; impressions: number }) => (r.impressions > 0 ? r.clicks / r.impressions : 0);

export function bucketOf(position: number): CtrBucket | null {
  if (position <= 0) return null;
  if (position < 1.5) return '1';
  if (position < 2.5) return '2';
  if (position < 3.5) return '3';
  if (position < 5.5) return '4-5';
  if (position < 10.5) return '6-10';
  return null;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Sitenin kendi CTR eğrisi: kova başına sayfa+sorgu CTR medyanı; örnek azsa genel eğri. */
export function siteCtrCurve(rows: PairRow[], t: Thresholds = OPPORTUNITY_THRESHOLDS): CtrCurve {
  const samples = new Map<CtrBucket, number[]>();
  for (const r of rows) {
    if (r.impressions < t.curve.minImpressions) continue;
    const b = bucketOf(r.position);
    if (b) samples.set(b, [...(samples.get(b) ?? []), ctrOf(r)]);
  }
  const ctr = {} as Record<CtrBucket, number>;
  const own = {} as Record<CtrBucket, boolean>;
  for (const b of BUCKETS) {
    const s = samples.get(b) ?? [];
    own[b] = s.length >= t.curve.minSamples;
    ctr[b] = own[b] ? median(s) : FALLBACK_CTR[b];
  }
  return { ctr, own };
}

/** Küçük harf, aksansız (Türkçe İ/ı dahil) */
export function foldText(text: string): string {
  return text.replace(/[İIı]/g, 'i').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

const STOPWORDS = new Set([
  've', 'ile', 'icin', 'bir', 'bu', 'su', 'de', 'da', 'mi', 'mu', 'ne', 'nedir', 'nasil', 'en', 'cok', 'gibi', 'hangi', 'kac',
  'the', 'a', 'an', 'of', 'for', 'to', 'in', 'on', 'and', 'or', 'how', 'what', 'is', 'are', 'best', 'with',
  'der', 'die', 'das', 'und', 'mit', 'fur', 'el', 'la', 'los', 'las', 'y', 'para', 'con', 'le', 'les', 'et', 'pour', 'avec', 'du', 'des',
]);

/** Anlamlı kelime kökleri: ilk 5 harf (Türkçe ekleri kabaca atar: "implantı" ≈ "implant"). */
export function stems(text: string): string[] {
  return [...new Set(foldText(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !STOPWORDS.has(w)).map((w) => w.slice(0, 5)))];
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const sb = new Set(b);
  const inter = a.filter((x) => sb.has(x)).length;
  return inter / (a.length + b.length - inter);
}

/** Adresin son parçasından okunur konu (bilinmeyen sayfalar için): `/blog/implant-fiyatlari/` → "implant fiyatlari" */
export function topicFromUrl(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return decodeURIComponent(parts.at(-1) ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_+]+/g, ' ');
  } catch {
    return '';
  }
}

function isBrandQuery(query: string, brandTerms: string[]): boolean {
  const q = foldText(query).replace(/\s+/g, '');
  return brandTerms.some((b) => {
    const term = foldText(b).replace(/\s+/g, '');
    return term.length >= 3 && q.includes(term);
  });
}

/** Güven: eşiğin kendisinde 0,5, eşiğin 10 katında 1 (logaritmik). */
function confidenceFor(volume: number, threshold: number): number {
  if (volume <= threshold) return 0.5;
  return round(Math.min(1, 0.5 + 0.5 * Math.log10(volume / threshold)), 2);
}

function card(type: OpportunityType, key: string, page: string | null, query: string | null, monthlyGain: number, confidence: number, data: Record<string, unknown>): OpportunityCard {
  const estimatedClicks = Math.max(0, Math.round(monthlyGain));
  const effort = OPPORTUNITY_EFFORT[type];
  return { type, key, page, query, estimatedClicks, effort, confidence, score: round((monthlyGain * confidence) / effort, 2), data };
}

function groupByPage<T extends { page: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(r.page, [...(map.get(r.page) ?? []), r]);
  return map;
}

/** A) Neredeyse kazanılmış: 4–20. sıradaki sorgular; hedef 3. sıranın CTR'ı. */
function strikingDistance(input: OpportunityInput, curve: CtrCurve, small: boolean, t: Thresholds): OpportunityCard[] {
  const s = t.striking;
  const minImpressions = small ? s.minImpressionsSmall : s.minImpressions;
  const targetCtr = curve.ctr[bucketOf(s.targetPosition)!];
  const hits = input.current
    .filter((r) => r.position >= s.minPosition && r.position <= s.maxPosition && r.impressions >= minImpressions && !isBrandQuery(r.query, input.brandTerms))
    .map((r) => ({ ...r, gain: r.impressions * Math.max(0, targetCtr - ctrOf(r)) * MONTH }))
    .filter((r) => r.gain > 0);
  return [...groupByPage(hits)].map(([page, rows]) => {
    rows.sort((a, b) => b.gain - a.gain);
    const gain = rows.reduce((a, r) => a + r.gain, 0);
    const impressions = rows.reduce((a, r) => a + r.impressions, 0);
    return card('striking_distance', page, page, rows[0]!.query, gain, confidenceFor(impressions, minImpressions), {
      queries: rows.slice(0, t.maxListed).map((r) => ({ query: r.query, impressions: r.impressions, clicks: r.clicks, position: round(r.position, 1), gain: round(r.gain) })),
      impressions,
      thresholds: { minPosition: s.minPosition, maxPosition: s.maxPosition, minImpressions, targetPosition: s.targetPosition, targetCtr: round(targetCtr, 4) },
    });
  });
}

/** B) Düşük CTR: ilk 10'da ama CTR, sitenin o sıradaki medyanının yarısından düşük. */
function lowCtr(input: OpportunityInput, curve: CtrCurve, small: boolean, t: Thresholds): OpportunityCard[] {
  const s = t.lowCtr;
  const minImpressions = small ? s.minImpressionsSmall : s.minImpressions;
  const hits = input.current.flatMap((r) => {
    const bucket = bucketOf(r.position);
    if (!bucket || r.position > s.maxPosition || r.impressions < minImpressions || isBrandQuery(r.query, input.brandTerms)) return [];
    const expected = curve.ctr[bucket];
    const ctr = ctrOf(r);
    if (ctr >= expected * s.ratio) return [];
    return [{ ...r, bucket, ctr, expected, gain: r.impressions * (expected - ctr) * MONTH }];
  });
  return [...groupByPage(hits)].map(([page, rows]) => {
    rows.sort((a, b) => b.gain - a.gain);
    const gain = rows.reduce((a, r) => a + r.gain, 0);
    const impressions = rows.reduce((a, r) => a + r.impressions, 0);
    return card('low_ctr', page, page, rows[0]!.query, gain, confidenceFor(impressions, minImpressions), {
      queries: rows.slice(0, t.maxListed).map((r) => ({
        query: r.query,
        impressions: r.impressions,
        position: round(r.position, 1),
        ctr: round(r.ctr, 4),
        expectedCtr: round(r.expected, 4),
        ownCurve: curve.own[r.bucket],
      })),
      impressions,
      thresholds: { maxPosition: s.maxPosition, minImpressions, ratio: s.ratio },
    });
  });
}

/** C) Düşen sayfalar: tıklama önceki 28 güne göre en az %30 düştü; geçen yıl da düştüyse "mevsimsel olabilir". */
function decay(input: OpportunityInput, t: Thresholds): OpportunityCard[] {
  const s = t.decay;
  const current = new Map(input.pagesCurrent.map((p) => [p.page, p]));
  const lyCur = input.pagesLastYear ? new Map(input.pagesLastYear.map((p) => [p.page, p])) : null;
  const lyPrev = input.pagesLastYearPrevious ? new Map(input.pagesLastYearPrevious.map((p) => [p.page, p])) : null;
  const pairsNow = groupByPage(input.current);
  const pairsBefore = groupByPage(input.previous);

  return input.pagesPrevious.flatMap((prev) => {
    if (prev.clicks < s.minPreviousClicks) return [];
    const now = current.get(prev.page) ?? { page: prev.page, clicks: 0, impressions: 0, position: 0 };
    if (now.clicks > prev.clicks * (1 - s.minDrop)) return [];

    let lastYearChange: number | null = null;
    const a = lyPrev?.get(prev.page);
    const b = lyCur?.get(prev.page);
    if (a && a.clicks >= s.seasonalMinPreviousClicks) lastYearChange = round(((b?.clicks ?? 0) - a.clicks) / a.clicks, 2);
    const seasonal = lastYearChange !== null && lastYearChange <= -s.minDrop;

    // Kaybedilen sorgular: tıklaması azalan ya da en az 1 sıra düşen (artık hiç görünmeyenler dahil)
    const nowByQuery = new Map((pairsNow.get(prev.page) ?? []).map((r) => [r.query, r]));
    const lost = (pairsBefore.get(prev.page) ?? [])
      .flatMap((p) => {
        const n = nowByQuery.get(p.query);
        const clicksLost = p.clicks - (n?.clicks ?? 0);
        const dropped = n ? n.position - p.position >= 1 : true;
        return clicksLost > 0 || dropped ? [{ query: p.query, clicksLost, previousPosition: round(p.position, 1), position: n ? round(n.position, 1) : null }] : [];
      })
      .sort((x, y) => y.clicksLost - x.clicksLost)
      .slice(0, t.maxListed);

    const gain = (prev.clicks - now.clicks) * MONTH;
    const confidence = round(confidenceFor(prev.clicks, s.minPreviousClicks) * (seasonal ? 0.5 : 1), 2);
    return [
      card('decay', prev.page, prev.page, lost[0]?.query ?? null, gain, confidence, {
        clicks: now.clicks,
        previousClicks: prev.clicks,
        change: round((now.clicks - prev.clicks) / prev.clicks, 2),
        position: now.position > 0 ? round(now.position, 1) : null,
        previousPosition: round(prev.position, 1),
        seasonal,
        lastYearChange,
        queries: lost,
        thresholds: { minDrop: s.minDrop, minPreviousClicks: s.minPreviousClicks },
      }),
    ];
  });
}

/** D) Kanibalizasyon: aynı sorguda en az 2 sayfa, ikincinin payı ≥ %20. Marka sorguları hariç. */
function cannibalization(input: OpportunityInput, curve: CtrCurve, t: Thresholds): OpportunityCard[] {
  const s = t.cannibalization;
  const byQuery = new Map<string, PairRow[]>();
  for (const r of input.current) if (r.impressions > 0) byQuery.set(r.query, [...(byQuery.get(r.query) ?? []), r]);
  return [...byQuery].flatMap(([query, rows]) => {
    if (rows.length < s.minPages || isBrandQuery(query, input.brandTerms)) return [];
    const total = rows.reduce((a, r) => a + r.impressions, 0);
    if (total < s.minImpressions) return [];
    rows.sort((a, b) => b.impressions - a.impressions);
    if (rows[1]!.impressions / total < s.minSecondShare) return [];
    const best = Math.min(...rows.map((r) => r.position));
    const bucket = bucketOf(best);
    const clicks = rows.reduce((a, r) => a + r.clicks, 0);
    const gain = bucket ? total * Math.max(0, curve.ctr[bucket] - clicks / total) * MONTH : 0;
    return [
      card('cannibalization', foldText(query), rows[0]!.page, query, gain, confidenceFor(total, s.minImpressions), {
        impressions: total,
        clicks,
        pages: rows.slice(0, t.maxListed).map((r) => ({ page: r.page, impressions: r.impressions, clicks: r.clicks, share: round(r.impressions / total, 2), position: round(r.position, 1) })),
        thresholds: { minSecondShare: s.minSecondShare, minImpressions: s.minImpressions },
      }),
    ];
  });
}

/** E) İçerik boşluğu: gösterim alan ama hiçbir sayfanın ana konusu olmayan sorgular, benzerlerle kümelenmiş. */
function contentGap(input: OpportunityInput, curve: CtrCurve, small: boolean, t: Thresholds): OpportunityCard[] {
  const s = t.contentGap;
  const minQuery = small ? s.minQueryImpressionsSmall : s.minQueryImpressions;
  const minCluster = small ? s.minClusterImpressionsSmall : s.minClusterImpressions;

  const pages = new Set([...input.pagesCurrent.map((p) => p.page), ...input.current.map((r) => r.page), ...input.pageTopics.keys()]);
  const topics = [...pages].map((p) => new Set(stems(`${input.pageTopics.get(p) ?? ''} ${topicFromUrl(p)}`)));
  const covered = (queryStems: string[]) => queryStems.length > 0 && topics.some((topic) => queryStems.every((w) => topic.has(w)));

  // Sorgu başına toplam (birden fazla sayfada görünebilir)
  const byQuery = new Map<string, { query: string; impressions: number; clicks: number; weighted: number; page: string; pageImpressions: number }>();
  for (const r of input.current) {
    const cur = byQuery.get(r.query) ?? { query: r.query, impressions: 0, clicks: 0, weighted: 0, page: r.page, pageImpressions: 0 };
    cur.impressions += r.impressions;
    cur.clicks += r.clicks;
    cur.weighted += r.position * r.impressions;
    if (r.impressions > cur.pageImpressions) Object.assign(cur, { page: r.page, pageImpressions: r.impressions });
    byQuery.set(r.query, cur);
  }
  const candidates = [...byQuery.values()]
    .map((q) => ({ ...q, position: q.impressions > 0 ? q.weighted / q.impressions : 0, stems: stems(q.query) }))
    .filter((q) => q.position > s.minPosition && q.impressions >= minQuery && q.stems.length > 0 && !isBrandQuery(q.query, input.brandTerms) && !covered(q.stems))
    .sort((a, b) => b.impressions - a.impressions);

  const clusters: (typeof candidates)[] = [];
  for (const q of candidates) {
    const home = clusters.find((c) => jaccard(c[0]!.stems, q.stems) >= s.similarity);
    if (home) home.push(q);
    else clusters.push([q]);
  }
  const targetCtr = curve.ctr['4-5'];
  return clusters.flatMap((members) => {
    const impressions = members.reduce((a, m) => a + m.impressions, 0);
    if (impressions < minCluster) return [];
    const head = members[0]!;
    return [
      card('content_gap', foldText(head.query), null, head.query, impressions * targetCtr * MONTH, confidenceFor(impressions, minCluster), {
        impressions,
        queries: members.slice(0, t.maxListed).map((m) => ({ query: m.query, impressions: m.impressions, position: round(m.position, 1), page: m.page })),
        thresholds: { minPosition: s.minPosition, minClusterImpressions: minCluster, targetCtr: round(targetCtr, 4) },
      }),
    ];
  });
}

/** 5 analiz; kartlar öncelik skoruna göre (büyük önce). */
export function findOpportunities(input: OpportunityInput, t: Thresholds = OPPORTUNITY_THRESHOLDS): OpportunityResult {
  const curve = siteCtrCurve(input.current, t);
  if (input.siteImpressions < t.minSiteImpressions || input.current.length === 0) return { status: 'insufficient_data', cards: [], curve };
  const small = input.siteImpressions < t.smallSiteImpressions;
  const cards = [
    ...strikingDistance(input, curve, small, t),
    ...lowCtr(input, curve, small, t),
    ...decay(input, t),
    ...cannibalization(input, curve, t),
    ...contentGap(input, curve, small, t),
  ]
    .filter((c) => c.estimatedClicks >= t.minMonthlyGain || c.type === 'cannibalization')
    .sort((a, b) => b.score - a.score || b.estimatedClicks - a.estimatedClicks);
  return { status: 'ok', cards, curve };
}

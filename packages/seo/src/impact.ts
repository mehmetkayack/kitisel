/**
 * Etki takibi (docs/kitisel-gelistirme-plani.md 1.6): Kitisel'le yapılan bir değişiklikten önceki 28 gün ile
 * sonraki 28/60/90 gün karşılaştırılır. Rakamlar sadece Search Console verisinden; tahmin karışmaz.
 *
 * Site geneline göre normalize: sayfa dışındaki trafik aynı dönemde %20 düştüyse sayfanın beklenen değeri de
 * %20 düşük alınır; kazanç = gerçekleşen − beklenen. Hepsi 28 günlük (aylık) hıza çevrilir ki farklı uzunluktaki
 * pencereler toplanabilsin.
 */

export const IMPACT_BASELINE_DAYS = 28;
export const IMPACT_WINDOWS = [28, 60, 90] as const;
export type ImpactWindowDays = (typeof IMPACT_WINDOWS)[number];

/** Site geneli düzeltme katsayısı bu aralıkta tutulur (çok küçük sitede tek gün oynaması sonucu uçurmasın) */
const FACTOR_MIN = 0.25;
const FACTOR_MAX = 4;

export interface DailyMetric {
  date: string;
  clicks: number;
  impressions: number;
  /** Ortalama sıra (gösterime göre ağırlıklandırılarak toplanır) */
  position: number;
}

export interface PeriodMetrics {
  clicks: number;
  impressions: number;
  /** 0-1; gösterim yoksa null */
  ctr: number | null;
  /** Gösterim ağırlıklı ortalama sıra; gösterim yoksa null */
  position: number | null;
}

export interface ImpactWindow {
  days: ImpactWindowDays;
  status: 'ready' | 'measuring';
  /** Ölçülüyorsa pencerenin dolmasına kalan gün (Search Console verisinin son gününe göre) */
  remainingDays: number;
  from: string;
  to: string;
  before: PeriodMetrics;
  after: PeriodMetrics;
  /** Sayfa dışı site trafiğinin değişimi (sonra/önce, günlük hız) */
  siteFactor: number;
  /** Aylık (28 gün) tıklama: gerçekleşen, site trendine göre beklenen ve fark */
  monthlyClicks: number;
  expectedMonthlyClicks: number;
  monthlyGain: number;
  /** Ham değişim (normalize edilmemiş), aylık */
  rawMonthlyChange: number;
}

export interface ImpactResult {
  /** `no_baseline`: değişiklikten önceki 28 günün verisi yok (Search Console geçmişi daha kısa) */
  status: 'ready' | 'measuring' | 'no_baseline';
  /** Değişiklik günü (ölçüme dahil değil) */
  doneDate: string;
  baseline: { from: string; to: string };
  windows: ImpactWindow[];
  /** Tamamlanmış en uzun pencere (özet bunu kullanır) */
  best: ImpactWindow | null;
}

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function sumPeriod(rows: DailyMetric[], from: string, to: string): PeriodMetrics {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    if (r.date < from || r.date > to) continue;
    clicks += r.clicks;
    impressions += r.impressions;
    weighted += r.position * r.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : null,
    position: impressions > 0 ? Math.round((weighted / impressions) * 10) / 10 : null,
  };
}

const round = (n: number) => Math.round(n);

/**
 * Bir değişikliğin etkisi.
 * @param page Sayfanın günlük verisi (adres varyantları birleştirilmiş)
 * @param site Sitenin günlük toplamı (sayfa dahil; burada çıkarılır)
 * @param latestDate Search Console verisinin son günü (ölçüm bu güne kadar)
 * @param earliestDate Sayfa verisinin ilk günü (önceki dönem tam mı)
 * @param isNew Yeni yazı: önceki dönem zaten boş, beklenen 0
 */
export function measureImpact(input: {
  doneDate: string;
  page: DailyMetric[];
  site: DailyMetric[];
  latestDate: string | null;
  earliestDate: string | null;
  isNew: boolean;
}): ImpactResult {
  const { doneDate, page, site, latestDate, earliestDate, isNew } = input;
  const baseline = { from: addDays(doneDate, -IMPACT_BASELINE_DAYS), to: addDays(doneDate, -1) };
  const noBaseline = !isNew && (!earliestDate || earliestDate > baseline.from);

  const before = isNew ? { clicks: 0, impressions: 0, ctr: null, position: null } : sumPeriod(page, baseline.from, baseline.to);
  const siteBefore = sumPeriod(site, baseline.from, baseline.to);

  const windows: ImpactWindow[] = IMPACT_WINDOWS.map((days) => {
    const from = addDays(doneDate, 1);
    const to = addDays(doneDate, days);
    const remainingDays = latestDate ? Math.max(0, daysBetween(latestDate, to)) : days;
    const status = remainingDays === 0 ? 'ready' : 'measuring';
    // Ölçülürken eldeki günlerle ara değer (arayüzde gösterilmez, sadece tamamlanınca)
    const end = status === 'ready' || !latestDate ? to : latestDate;
    const span = Math.max(1, daysBetween(from, end) + 1);
    const after = sumPeriod(page, from, end);
    const siteAfter = sumPeriod(site, from, end);

    const otherBefore = (siteBefore.clicks - before.clicks) / IMPACT_BASELINE_DAYS;
    const otherAfter = (siteAfter.clicks - after.clicks) / span;
    const siteFactor = otherBefore > 0 ? Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, otherAfter / otherBefore)) : 1;

    const monthlyClicks = (after.clicks / span) * IMPACT_BASELINE_DAYS;
    const expectedMonthlyClicks = before.clicks * siteFactor;
    return {
      days,
      status,
      remainingDays,
      from,
      to,
      before,
      after,
      siteFactor: Math.round(siteFactor * 100) / 100,
      monthlyClicks: round(monthlyClicks),
      expectedMonthlyClicks: round(expectedMonthlyClicks),
      monthlyGain: round(monthlyClicks - expectedMonthlyClicks),
      rawMonthlyChange: round(monthlyClicks - before.clicks),
    };
  });

  const best = [...windows].reverse().find((w) => w.status === 'ready') ?? null;
  return {
    status: noBaseline ? 'no_baseline' : best ? 'ready' : 'measuring',
    doneDate,
    baseline,
    windows,
    best: noBaseline ? null : best,
  };
}

/**
 * Search Console aynı sayfayı farklı yazımla raporlayabilir (http/https, www, sondaki eğik çizgi):
 * eşleştirme için olası adresler.
 */
export function pageUrlVariants(url: string): string[] {
  const m = /^https?:\/\/(?:www\.)?([^?#]*?)\/*$/i.exec(url.trim());
  if (!m) return [url];
  const rest = m[1]!;
  const out = new Set<string>([url]);
  for (const scheme of ['https://', 'http://']) for (const www of ['', 'www.']) for (const slash of ['', '/']) out.add(`${scheme}${www}${rest}${slash}`);
  return [...out];
}

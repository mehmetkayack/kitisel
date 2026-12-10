import { brandProfilesRepository, existingPagesRepository, gscConnectionsRepository, gscMetricsRepository, opportunitiesRepository, sitesRepository } from '@upvine/db';
import type { GscAggregate } from '@upvine/db';
import { findOpportunities } from '@upvine/seo';
import type { OpportunityResult, PageRow } from '@upvine/seo';
import type { JobDeps } from './site-jobs';

/** Karşılaştırma dönemi (Search Console standart görünümü) */
export const OPPORTUNITY_PERIOD_DAYS = 28;
/** Geçen yılın aynı dönemi: 52 hafta (haftanın günleri aynı kalır) */
const YEAR_DAYS = 364;

const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const pageRows = (rows: GscAggregate[]): PageRow[] => rows.map((r) => ({ page: r.key, clicks: r.clicks, impressions: r.impressions, position: r.position }));

/** Marka sorguları: marka adı, site adı; alan adı kökü sadece 8+ harfse (kısa kökler sıradan kelimedir). */
export function brandTermsFor(names: (string | null | undefined)[], domain: string): string[] {
  const root = domain.toLowerCase().replace(/^www\./, '').split('.')[0] ?? '';
  return [...new Set([...names.filter((n): n is string => !!n?.trim()), ...(root.length >= 8 ? [root] : [])])];
}

/**
 * Fırsatları son veriye göre yeniden hesaplar (eşitleme sonrası). Son 28 gün ile önceki 28 gün; sayfa verisi
 * geriye yeterince uzanıyorsa geçen yılın aynı dönemleri (mevsimsellik).
 */
export async function computeOpportunities(deps: Pick<JobDeps, 'logger'>, orgId: string, siteId: string, now = new Date()): Promise<OpportunityResult | null> {
  const [site, latest] = await Promise.all([sitesRepository.findById(orgId, siteId), gscMetricsRepository.latestDate(orgId, siteId)]);
  if (!site || !latest) return null;
  const from = shift(latest, -(OPPORTUNITY_PERIOD_DAYS - 1));
  const prevTo = shift(from, -1);
  const prevFrom = shift(prevTo, -(OPPORTUNITY_PERIOD_DAYS - 1));
  const earliest = await gscMetricsRepository.earliestPageDate(orgId, siteId);
  const hasLastYear = !!earliest && earliest <= shift(prevFrom, -YEAR_DAYS);

  const [current, previous, pagesCurrent, pagesPrevious, pagesLastYear, pagesLastYearPrevious, totals, brand, pages] = await Promise.all([
    gscMetricsRepository.pairs(orgId, siteId, from, latest),
    gscMetricsRepository.pairs(orgId, siteId, prevFrom, prevTo),
    gscMetricsRepository.pageTotals(orgId, siteId, from, latest),
    gscMetricsRepository.pageTotals(orgId, siteId, prevFrom, prevTo),
    hasLastYear ? gscMetricsRepository.pageTotals(orgId, siteId, shift(from, -YEAR_DAYS), shift(latest, -YEAR_DAYS)) : null,
    hasLastYear ? gscMetricsRepository.pageTotals(orgId, siteId, shift(prevFrom, -YEAR_DAYS), shift(prevTo, -YEAR_DAYS)) : null,
    gscMetricsRepository.dailyTotals(orgId, siteId, from, latest),
    brandProfilesRepository.findForSite(orgId, siteId),
    existingPagesRepository.list(orgId, siteId),
  ]);

  const result = findOpportunities({
    current,
    previous,
    pagesCurrent: pageRows(pagesCurrent),
    pagesPrevious: pageRows(pagesPrevious),
    pagesLastYear: pagesLastYear ? pageRows(pagesLastYear) : null,
    pagesLastYearPrevious: pagesLastYearPrevious ? pageRows(pagesLastYearPrevious) : null,
    siteImpressions: totals.reduce((a, d) => a + d.impressions, 0),
    brandTerms: brandTermsFor([brand?.brandName, site.name], site.domain),
    pageTopics: new Map(pages.map((p) => [p.url, [p.title, p.h1].filter(Boolean).join(' ')])),
  });

  await opportunitiesRepository.sync(orgId, siteId, result.cards, now);
  await gscConnectionsRepository.update(orgId, siteId, { opportunitiesAt: now });
  deps.logger.info({ siteId, status: result.status, cards: result.cards.length, window: [from, latest], lastYear: hasLastYear }, 'opportunities computed');
  return result;
}

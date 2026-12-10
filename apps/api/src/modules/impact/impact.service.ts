import { gscConnectionsRepository, gscMetricsRepository, impactActionsRepository, productEventsRepository } from '@upvine/db';
import type { ImpactAction } from '@upvine/db';
import { addDays, IMPACT_BASELINE_DAYS, IMPACT_WINDOWS, measureImpact, pageUrlVariants } from '@upvine/seo';
import type { DailyMetric, ImpactWindow } from '@upvine/seo';
import type { ImpactDto, ImpactItemDto, ImpactSeriesDto, ImpactWindowDto } from '@upvine/shared';
import { AppError } from '../../lib/errors';
import { loadSite } from '../sites/sites.service';
import type { SiteContext } from '../sites/sites.service';

const LONGEST = IMPACT_WINDOWS[IMPACT_WINDOWS.length - 1]!;
const dateOf = (d: Date) => d.toISOString().slice(0, 10);
const minDate = (a: string, b: string) => (a < b ? a : b);

function toWindowDto(w: ImpactWindow): ImpactWindowDto {
  return {
    days: w.days,
    status: w.status,
    remainingDays: w.remainingDays,
    before: w.before,
    after: w.after,
    siteFactor: w.siteFactor,
    monthlyClicks: w.monthlyClicks,
    expectedMonthlyClicks: w.expectedMonthlyClicks,
    monthlyGain: w.monthlyGain,
    rawMonthlyChange: w.rawMonthlyChange,
  };
}

/**
 * Etki takibi (plan 1.6): Kitisel'le yapılan değişikliklerin önce/sonra karşılaştırması. Hesap okuma anında
 * (aksiyon sayısı az, Search Console verisi veritabanında); yapay zekâ ya da dış istek yok.
 */
export function createImpactService() {
  async function pageSeries(ctx: SiteContext, siteId: string, action: ImpactAction, latest: string): Promise<DailyMetric[]> {
    const done = dateOf(action.doneAt);
    return gscMetricsRepository.pageDailyFor(ctx.orgId, siteId, pageUrlVariants(action.page), addDays(done, -IMPACT_BASELINE_DAYS), minDate(addDays(done, LONGEST), latest));
  }

  return {
    async list(ctx: SiteContext, siteId: string): Promise<ImpactDto> {
      await loadSite(ctx, siteId);
      const empty: ImpactDto['summary'] = { measured: 0, measuring: 0, monthlyGain: 0, nextReadyInDays: null };
      const conn = await gscConnectionsRepository.findForSite(ctx.orgId, siteId);
      if (!conn?.property) return { state: 'not_connected', latestDate: null, summary: empty, items: [] };
      const latest = await gscMetricsRepository.latestDate(ctx.orgId, siteId);
      if (!latest) return { state: 'syncing', latestDate: null, summary: empty, items: [] };

      const actions = await impactActionsRepository.list(ctx.orgId, siteId);
      if (!actions.length) return { state: 'ready', latestDate: latest, summary: empty, items: [] };
      const earliest = await gscMetricsRepository.earliestPageDate(ctx.orgId, siteId);
      const oldest = actions.reduce((min, a) => minDate(min, dateOf(a.doneAt)), latest);
      const site = await gscMetricsRepository.dailyTotals(ctx.orgId, siteId, addDays(oldest, -IMPACT_BASELINE_DAYS), latest);

      const items: ImpactItemDto[] = [];
      for (const a of actions) {
        const r = measureImpact({ doneDate: dateOf(a.doneAt), page: await pageSeries(ctx, siteId, a, latest), site, latestDate: latest, earliestDate: earliest, isNew: a.kind === 'article' });
        items.push({
          id: a.id,
          kind: a.kind,
          opportunityType: a.opportunityType,
          title: a.title,
          page: a.page,
          doneAt: a.doneAt.toISOString(),
          status: r.status,
          remainingDays: r.windows[0]!.remainingDays,
          best: r.best ? toWindowDto(r.best) : null,
          windows: r.windows.map(toWindowDto),
        });
      }
      const measured = items.filter((i) => i.status === 'ready');
      const measuring = items.filter((i) => i.status === 'measuring');
      const summary = {
        measured: measured.length,
        measuring: measuring.length,
        monthlyGain: measured.reduce((sum, i) => sum + i.best!.monthlyGain, 0),
        nextReadyInDays: measuring.length ? Math.min(...measuring.map((i) => i.remainingDays)) : null,
      };
      await productEventsRepository.record('impact_report_viewed', { orgId: ctx.orgId, userId: ctx.userId, props: { measured: summary.measured, measuring: summary.measuring } });
      return { state: 'ready', latestDate: latest, summary, items };
    },

    /** Grafik: değişiklikten 28 gün önce → en fazla 90 gün sonra, eksik günler 0 */
    async series(ctx: SiteContext, siteId: string, actionId: string): Promise<ImpactSeriesDto> {
      await loadSite(ctx, siteId);
      const action = await impactActionsRepository.findById(ctx.orgId, siteId, actionId);
      if (!action) throw new AppError('not_found');
      const latest = await gscMetricsRepository.latestDate(ctx.orgId, siteId);
      const doneDate = dateOf(action.doneAt);
      if (!latest) return { doneDate, points: [] };
      const rows = new Map((await pageSeries(ctx, siteId, action, latest)).map((r) => [r.date, r]));
      const points: ImpactSeriesDto['points'] = [];
      for (let d = addDays(doneDate, -IMPACT_BASELINE_DAYS); d <= minDate(addDays(doneDate, LONGEST), latest); d = addDays(d, 1)) {
        const r = rows.get(d);
        points.push({ date: d, clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0 });
      }
      return { doneDate, points };
    },
  };
}

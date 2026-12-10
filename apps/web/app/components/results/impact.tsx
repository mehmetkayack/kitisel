import { ArrowDownRight, ArrowUpRight, ExternalLink, Minus, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { ImpactItemDto, ImpactWindowDto, SiteDto } from '@upvine/shared';
import { Alert, Badge, Button, Card, CardContent, EmptyState, LineChart, Skeleton } from '@upvine/ui';
import { useImpact, useImpactSeries, useSearchConsoleMutations } from '../../lib/results';
import { useFormatters } from '../../lib/sites';

/** Aylık (28 gün) hıza çevirir: 60 ve 90 günlük pencereler önceki 28 günle karşılaştırılabilsin */
const monthly = (value: number, days: number) => Math.round((value / days) * 28);

function Gain({ value, className }: { value: number; className?: string }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  // Yeşil sadece iyi haber; düşüş nötr metin, yön ikon + işaretle de söylenir
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus;
  return (
    <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${value > 0 ? 'text-growth-text' : 'text-ink'} ${className ?? ''}`}>
      <Icon aria-hidden className="size-4 shrink-0" />
      {t('impact.perMonth', { value: `${value > 0 ? '+' : ''}${fmt.number(value)}` })}
    </span>
  );
}

function WindowsTable({ item }: { item: ImpactItemDto }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const ready = item.windows.filter((w) => w.status === 'ready');
  const pos = (n: number | null) => (n === null ? '—' : n.toFixed(1));
  const pair = (a: string, b: string) => `${a} → ${b}`;
  return (
    <div className="overflow-x-auto rounded-control border border-border">
      <table className="w-full min-w-[34rem] border-collapse text-sm">
        <caption className="sr-only">{t('impact.tableCaption')}</caption>
        <thead>
          <tr className="border-b border-border bg-surface-muted text-left text-ink-muted">
            <th scope="col" className="px-3 py-2 font-medium">{t('impact.columns.window')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('impact.columns.clicks')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('impact.columns.impressions')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('impact.columns.position')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('impact.columns.gain')}</th>
          </tr>
        </thead>
        <tbody>
          {ready.map((w: ImpactWindowDto) => (
            <tr key={w.days} className="border-b border-border last:border-b-0">
              <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap text-ink">
                {t('impact.window', { days: w.days })}
              </th>
              <td className="px-3 py-2 whitespace-nowrap text-ink tabular-nums">{pair(fmt.number(w.before.clicks), fmt.number(w.monthlyClicks))}</td>
              <td className="px-3 py-2 whitespace-nowrap text-ink tabular-nums">{pair(fmt.number(w.before.impressions), fmt.number(monthly(w.after.impressions, w.days)))}</td>
              <td className="px-3 py-2 whitespace-nowrap text-ink tabular-nums">{pair(pos(w.before.position), pos(w.after.position))}</td>
              <td className="px-3 py-2 whitespace-nowrap">
                <Gain value={w.monthlyGain} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ImpactChart({ siteId, item }: { siteId: string; item: ImpactItemDto }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const series = useImpactSeries(siteId, item.id, true);
  if (series.isPending) return <Skeleton className="h-52 w-full" />;
  if (!series.data?.points.length) return null;
  const points = series.data.points;
  const index = points.findIndex((p) => p.date === series.data.doneDate);
  return (
    <LineChart
      title={t('impact.chartTitle')}
      summary={t('impact.chartSummary', { date: fmt.day(series.data.doneDate) })}
      points={points.map((p) => ({ label: fmt.shortDate(p.date), value: p.clicks }))}
      marker={index >= 0 ? { index, label: t('impact.chartMarker') } : undefined}
      formatValue={(n) => fmt.number(Math.round(n))}
      tableLabel={t('overview.showTable')}
      columnLabel={t('overview.date')}
      valueLabel={t('overview.metrics.clicks')}
    />
  );
}

function ImpactRow({ siteId, item }: { siteId: string; item: ImpactItemDto }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const [open, setOpen] = useState(false);
  const kind = item.kind === 'opportunity' && item.opportunityType ? t(`opportunities.types.${item.opportunityType}.label`) : t(`impact.kinds.${item.kind}`);
  const best = item.best;

  let result;
  if (item.status === 'ready' && best) {
    result = (
      <div className="flex flex-col items-start gap-0.5 sm:items-end">
        <Gain value={best.monthlyGain} className="text-base" />
        <span className="text-xs text-ink-muted">{t('impact.measuredOver', { days: best.days })}</span>
      </div>
    );
  } else if (item.status === 'measuring') {
    result = <Badge tone="info">{t('impact.measuring', { days: item.remainingDays })}</Badge>;
  } else {
    result = <span className="text-sm text-ink-muted">{t('impact.noBaseline')}</span>;
  }

  return (
    <li>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{kind}</Badge>
                <span className="text-xs text-ink-muted">{t('impact.doneOn', { date: fmt.date(item.doneAt) })}</span>
              </div>
              <h3 className="font-medium break-words text-ink">{item.title}</h3>
              <a href={item.page} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm break-all text-primary sm:min-h-0">
                {item.page.replace(/^https?:\/\/(www\.)?/, '')}
                <ExternalLink aria-hidden className="size-3.5 shrink-0" />
              </a>
            </div>
            <div className="shrink-0">{result}</div>
          </div>
          {item.status === 'ready' && best ? (
            <details className="text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-primary">{t('impact.details')}</summary>
              <div className="flex flex-col gap-4 pt-2">
                <p className="text-ink-muted">
                  {item.kind === 'article'
                    ? t('impact.explainNew', { clicks: fmt.number(best.monthlyClicks) })
                    : t('impact.explain', {
                        before: fmt.number(best.before.clicks),
                        expected: fmt.number(best.expectedMonthlyClicks),
                        site: `${best.siteFactor > 1 ? '+' : ''}${fmt.percent(best.siteFactor - 1)}`,
                        actual: fmt.number(best.monthlyClicks),
                      })}
                </p>
                <WindowsTable item={item} />
                {open ? <ImpactChart siteId={siteId} item={item} /> : null}
              </div>
            </details>
          ) : null}
        </CardContent>
      </Card>
    </li>
  );
}

/**
 * Etki (plan 1.6): Kitisel'le yapılan her değişiklik için önceki 28 gün ile sonraki 28/60/90 gün.
 * Rakamlar sadece Search Console'dan; tahmini değer yok.
 */
export function ImpactTab({ site }: { site: SiteDto }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const impact = useImpact(site.id);
  const { connect } = useSearchConsoleMutations(site.id);

  if (impact.isPending) return <Skeleton className="h-64 w-full" />;
  const data = impact.data;
  if (!data) return <Alert tone="danger">{t('overview.loadFailed')}</Alert>;

  if (data.state === 'not_connected') {
    return (
      <EmptyState
        icon={TrendingUp}
        title={t('impact.connectTitle')}
        body={t('impact.connectBody')}
        action={
          <Button onClick={() => connect.mutate()} loading={connect.isPending}>
            {t('searchConsole.connect')}
          </Button>
        }
      />
    );
  }
  if (data.state === 'syncing') {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('overview.syncing')}
      </p>
    );
  }
  if (!data.items.length) {
    return (
      <EmptyState
        icon={TrendingUp}
        title={t('impact.emptyTitle')}
        body={t('impact.emptyBody')}
        action={
          <Button asChild variant="secondary">
            <Link to="/app">{t('impact.emptyAction')}</Link>
          </Button>
        }
      />
    );
  }

  const { summary } = data;
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold text-ink">{t('impact.title')}</h2>
          {summary.measured > 0 ? (
            <>
              <Gain value={summary.monthlyGain} className="text-2xl" />
              <p className="text-sm text-ink">{t('impact.summaryMeasured', { count: summary.measured })}</p>
            </>
          ) : null}
          {summary.measuring > 0 ? (
            <p className="text-sm text-ink-muted">{t('impact.summaryMeasuring', { count: summary.measuring, days: summary.nextReadyInDays ?? 0 })}</p>
          ) : null}
          <p className="text-xs text-ink-muted">{t('impact.method', { date: data.latestDate ? fmt.day(data.latestDate) : '—' })}</p>
        </CardContent>
      </Card>
      <ul className="flex flex-col gap-3" aria-label={t('impact.listLabel')}>
        {data.items.map((item) => (
          <ImpactRow key={item.id} siteId={site.id} item={item} />
        ))}
      </ul>
    </div>
  );
}

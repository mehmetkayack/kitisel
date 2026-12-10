import { BarChart3, CheckCircle2, ExternalLink, Hourglass, Inbox, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { OPPORTUNITY_DISMISS_REASONS } from '@upvine/shared';
import type { OpportunityDismissReason, OpportunityDto, SiteDto, TopicDto } from '@upvine/shared';
import { Badge, Button, Card, CardContent, Dialog, DialogContent, EmptyState, RadioCards, Skeleton, toast, toastUndo } from '@upvine/ui';
import { api } from '../../lib/api';
import { useOpportunities, useOpportunityAction, useSearchConsoleMutations } from '../../lib/results';
import { topicsKey, useApiErrorToast, useFormatters, useRefreshMutations } from '../../lib/sites';
import { RefreshDialog } from '../sites/refresh-dialog';

/** Adresin okunur kısmı: yol (alan adı olmadan) */
function shortPath(url: string | null): string {
  if (!url) return '';
  try {
    const path = decodeURIComponent(new URL(url).pathname);
    return path === '/' ? new URL(url).hostname : path;
  } catch {
    return url;
  }
}

const pct = (ratio: number | undefined, digits = 0) => (ratio === undefined ? '' : String(Math.round(ratio * 100 * 10 ** digits) / 10 ** digits));

function useTitle() {
  const { t } = useTranslation('sites');
  return (o: OpportunityDto) => {
    const first = o.evidence.queries?.[0];
    return t(`opportunities.types.${o.type}.title`, {
      query: o.query ?? '',
      position: Math.round(first?.position ?? o.evidence.position ?? 0),
      page: shortPath(o.page),
      drop: pct(o.evidence.change === undefined ? undefined : -o.evidence.change),
      pages: o.evidence.pages?.length ?? 2,
    });
  };
}

/** "Neden bunu görüyorum?": hangi veri, hangi eşik + kanıt tablosu */
function Evidence({ o }: { o: OpportunityDto }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const th = o.evidence.thresholds;
  const why = t(`opportunities.types.${o.type}.why`, {
    min: th.minPosition,
    max: th.maxPosition,
    minImpressions: th.minImpressions,
    targetCtr: pct(th.targetCtr, 1),
    clicks: fmt.number(o.evidence.clicks ?? 0),
    previousClicks: fmt.number(o.evidence.previousClicks ?? 0),
    minDrop: pct(th.minDrop),
    minPreviousClicks: th.minPreviousClicks,
    minShare: pct(th.minSecondShare),
    impressions: fmt.number(o.evidence.impressions ?? 0),
    minPosition: th.minPosition,
  });

  type Col = { key: string; label: string; cell: (row: Record<string, unknown>) => string };
  const num = (v: unknown) => (typeof v === 'number' ? fmt.number(v) : '–');
  const ratio = (v: unknown) => (typeof v === 'number' ? fmt.percent(v) : '–');
  const col = (key: string, cell: Col['cell']): Col => ({ key, label: t(`opportunities.columns.${key}`), cell });
  const query = col('query', (r) => String(r.query ?? ''));
  const columns: Record<OpportunityDto['type'], Col[]> = {
    striking_distance: [query, col('impressions', (r) => num(r.impressions)), col('position', (r) => num(r.position))],
    low_ctr: [query, col('impressions', (r) => num(r.impressions)), col('position', (r) => num(r.position)), col('ctr', (r) => ratio(r.ctr)), col('expectedCtr', (r) => ratio(r.expectedCtr))],
    decay: [query, col('previousPosition', (r) => num(r.previousPosition)), col('position', (r) => num(r.position)), col('clicksLost', (r) => num(r.clicksLost))],
    cannibalization: [col('page', (r) => shortPath(String(r.page ?? ''))), col('impressions', (r) => num(r.impressions)), col('share', (r) => ratio(r.share)), col('position', (r) => num(r.position))],
    content_gap: [query, col('impressions', (r) => num(r.impressions)), col('position', (r) => num(r.position))],
  };
  const rows = (o.type === 'cannibalization' ? o.evidence.pages : o.evidence.queries) as Record<string, unknown>[] | undefined;

  return (
    <details className="group text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-primary hover:underline">{t('opportunities.why')}</summary>
      <div className="flex flex-col gap-3 pt-1">
        <p className="text-ink-muted">{why}</p>
        {o.evidence.seasonal ? <p className="text-warning">{t('opportunities.seasonal', { drop: pct(o.evidence.lastYearChange === null || o.evidence.lastYearChange === undefined ? undefined : -o.evidence.lastYearChange) })}</p> : null}
        {rows?.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-ink-muted">
                  {columns[o.type].map((c) => (
                    <th key={c.key} scope="col" className="py-2 pr-3 font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-b border-border last:border-b-0">
                    {columns[o.type].map((c, j) => (
                      <td key={c.key} className={j === 0 ? 'py-2 pr-3 break-words text-ink' : 'py-2 pr-3 whitespace-nowrap text-ink tabular-nums'}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** "Yap": adımlar + ilgili akış (yenileme önerisi / konu ekleme) + "Yaptım" */
function DoDialog({ o, site, open, onOpenChange, onRefresh }: { o: OpportunityDto; site: SiteDto; open: boolean; onOpenChange: (v: boolean) => void; onRefresh: (refreshId: string) => void }) {
  const { t } = useTranslation('sites');
  const title = useTitle();
  const action = useOpportunityAction(site.id);
  const { request } = useRefreshMutations(site.id);
  const qc = useQueryClient();
  const onError = useApiErrorToast();
  const [adding, setAdding] = useState(false);

  const addTopic = async () => {
    if (!o.query) return;
    setAdding(true);
    try {
      await api<TopicDto>(`/sites/${site.id}/topics`, { method: 'POST', body: { title: o.query, keyword: o.query } });
      void qc.invalidateQueries({ queryKey: topicsKey(site.id) });
      void qc.invalidateQueries({ queryKey: ['content'] });
      toast.success(t('opportunities.toasts.topicAdded'));
      action.mutate({ id: o.id, input: { action: 'done' } });
      onOpenChange(false);
    } catch (err) {
      onError(err);
    } finally {
      setAdding(false);
    }
  };

  const markDone = () =>
    action.mutate(
      { id: o.id, input: { action: 'done' } },
      {
        onSuccess: () => {
          onOpenChange(false);
          toastUndo(t('opportunities.toasts.done'), t('opportunities.toasts.undo'), () => action.mutate({ id: o.id, input: { action: 'reopen' } }));
        },
      },
    );

  const canRefresh = !!o.postId && o.type !== 'content_gap';
  const canAddTopic = o.type === 'content_gap' && (o.query?.length ?? 0) >= 5;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('opportunities.doDialog.title')}
        description={title(o)}
        footer={
          <>
            {o.page ? (
              <Button variant="ghost" asChild>
                <a href={o.page} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden />
                  {t('opportunities.doDialog.openPage')}
                </a>
              </Button>
            ) : null}
            {canRefresh ? (
              <Button variant="secondary" loading={request.isPending} onClick={() =>
                  request.mutate(o.postId!, {
                    onSuccess: (r) => {
                      onOpenChange(false);
                      onRefresh(r.id);
                    },
                  })
                }>
                <Sparkles aria-hidden />
                {t('opportunities.doDialog.openRefresh')}
              </Button>
            ) : null}
            {canAddTopic ? (
              <Button variant="secondary" loading={adding} onClick={() => void addTopic()}>
                {t('opportunities.doDialog.addTopic')}
              </Button>
            ) : null}
            <Button loading={action.isPending} onClick={markDone}>
              <CheckCircle2 aria-hidden />
              {t('opportunities.actions.done')}
            </Button>
          </>
        }
      >
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-ink">
          {(['step1', 'step2', 'step3'] as const).map((s) => (
            <li key={s}>{t(`opportunities.types.${o.type}.${s}`)}</li>
          ))}
        </ol>
        <p className="text-sm text-ink-muted">{t('opportunities.doDialog.doneNote')}</p>
      </DialogContent>
    </Dialog>
  );
}

function DismissDialog({ o, siteId, open, onOpenChange }: { o: OpportunityDto; siteId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation('sites');
  const action = useOpportunityAction(siteId);
  const [reason, setReason] = useState<OpportunityDismissReason>('not_relevant');
  const submit = () =>
    action.mutate(
      { id: o.id, input: { action: 'dismiss', reason } },
      {
        onSuccess: () => {
          onOpenChange(false);
          toastUndo(t('opportunities.toasts.dismissed'), t('opportunities.toasts.undo'), () => action.mutate({ id: o.id, input: { action: 'reopen' } }));
        },
      },
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('opportunities.dismissDialog.title')}
        description={t('opportunities.dismissDialog.description')}
        footer={
          <Button loading={action.isPending} onClick={submit}>
            {t('opportunities.dismissDialog.submit')}
          </Button>
        }
      >
        <RadioCards
          legend={t('opportunities.dismissDialog.title')}
          className="[&_legend]:sr-only"
          columns={1}
          value={reason}
          onValueChange={(v) => setReason(v as OpportunityDismissReason)}
          options={OPPORTUNITY_DISMISS_REASONS.map((r) => ({ value: r, label: t(`opportunities.dismissDialog.reasons.${r}`) }))}
        />
      </DialogContent>
    </Dialog>
  );
}

function OpportunityItem({ o, site, onRefresh }: { o: OpportunityDto; site: SiteDto; onRefresh: (refreshId: string) => void }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const title = useTitle();
  const action = useOpportunityAction(site.id);
  const [doing, setDoing] = useState(false);
  const [dismissing, setDismissing] = useState(false);

  const start = () => {
    setDoing(true);
    action.mutate({ id: o.id, input: { action: 'start' } });
  };
  const snooze = () =>
    action.mutate(
      { id: o.id, input: { action: 'snooze' } },
      { onSuccess: () => toastUndo(t('opportunities.toasts.snoozed'), t('opportunities.toasts.undo'), () => action.mutate({ id: o.id, input: { action: 'reopen' } })) },
    );

  return (
    <li className="flex flex-col gap-2 border-b border-border py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={o.type === 'decay' ? 'warning' : 'info'}>{t(`opportunities.types.${o.type}.label`)}</Badge>
        {o.page && o.type !== 'decay' ? <span className="min-w-0 text-xs break-all text-ink-muted">{shortPath(o.page)}</span> : null}
        {!o.page ? <span className="text-xs text-ink-muted">{t('opportunities.newPage')}</span> : null}
      </div>
      <h3 className="font-semibold break-words text-ink">{title(o)}</h3>
      <p className="text-sm text-ink-muted">
        <span className="font-medium text-ink tabular-nums">{t('opportunities.estimate', { clicks: fmt.number(o.estimatedClicks) })}</span>
        {' · '}
        {t('opportunities.estimateNote')}
        {' · '}
        {t('opportunities.effortLabel', { effort: t(`opportunities.effort.${o.effort}`) })}
      </p>
      <Evidence o={o} />
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={start}>
          {t('opportunities.actions.do')}
        </Button>
        <Button variant="ghost" onClick={snooze} disabled={action.isPending}>
          {t('opportunities.actions.later')}
        </Button>
        <Button variant="ghost" onClick={() => setDismissing(true)}>
          {t('opportunities.actions.dismiss')}
        </Button>
      </div>
      <DoDialog o={o} site={site} open={doing} onOpenChange={setDoing} onRefresh={onRefresh} />
      <DismissDialog o={o} siteId={site.id} open={dismissing} onOpenChange={setDismissing} />
    </li>
  );
}

/**
 * "Bu hafta yapılacaklar" (plan 1.3): Search Console verisinden çıkan, öncelik sırasıyla en fazla 5 aksiyon.
 * Bağlantı yoksa, eşitleme sürerken, veri azken ya da fırsat yokken anlamlı bir boş durum gösterilir.
 */
export function WeeklyActions({ site }: { site: SiteDto }) {
  const { t } = useTranslation('sites');
  const fmt = useFormatters();
  const query = useOpportunities(site.id);
  const { connect } = useSearchConsoleMutations(site.id);
  const [refreshId, setRefreshId] = useState<string | null>(null);
  const data = query.data;

  if (query.isPending) return <Skeleton className="h-64 w-full" />;
  if (!data) return null;

  if (data.state === 'not_connected') {
    return (
      <EmptyState
        icon={BarChart3}
        title={t('opportunities.states.notConnected.title')}
        body={t('opportunities.states.notConnected.body')}
        action={
          <Button onClick={() => connect.mutate()} loading={connect.isPending}>
            {t('opportunities.states.notConnected.action')}
          </Button>
        }
      />
    );
  }
  if (data.state === 'syncing') {
    return <EmptyState icon={Hourglass} title={t('opportunities.states.syncing.title')} body={t('opportunities.states.syncing.body')} />;
  }
  if (data.state === 'insufficient_data') {
    return <EmptyState icon={Inbox} title={t('opportunities.states.insufficient.title')} body={t('opportunities.states.insufficient.body')} />;
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold text-ink">{t('opportunities.title')}</h2>
          <p className="text-sm text-ink-muted">{t('opportunities.description')}</p>
          {data.period ? <p className="text-xs text-ink-muted">{t('opportunities.period', { from: fmt.day(data.period.from), to: fmt.day(data.period.to) })}</p> : null}
        </div>
        {data.items.length === 0 ? (
          <EmptyState icon={CheckCircle2} titleAs="h3" title={t('opportunities.states.empty.title')} body={t('opportunities.states.empty.body')} />
        ) : (
          <ol className="flex flex-col">
            {data.items.map((o) => (
              <OpportunityItem key={o.id} o={o} site={site} onRefresh={setRefreshId} />
            ))}
          </ol>
        )}
        {data.openCount > data.items.length || !data.historyReady ? (
          <div className="flex flex-col gap-1 text-xs text-ink-muted">
            {data.openCount > data.items.length ? <p>{t('opportunities.totalOpen', { total: data.openCount })}</p> : null}
            {data.historyReady ? null : <p>{t('opportunities.historyPending')}</p>}
          </div>
        ) : null}
      </CardContent>
      <RefreshDialog siteId={site.id} refreshId={refreshId} onClose={() => setRefreshId(null)} />
    </Card>
  );
}

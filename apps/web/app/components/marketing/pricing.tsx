import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PLAN_CODES, PLANS } from '@upvine/config';
import type { BillingInterval, PlanCode } from '@upvine/config';
import { Badge, Button, Card, CardContent, cn } from '@upvine/ui';

/** Pazarlama sayfalarında bölüm başlığı (üst etiket + başlık + açıklama). */
export function SectionHeading({
  id,
  eyebrow,
  title,
  body,
  as: Heading = 'h2',
  onDark = false,
  eyebrowLang,
  align = 'center',
}: {
  id: string;
  eyebrow: string;
  title: ReactNode;
  body?: ReactNode;
  as?: 'h1' | 'h2';
  onDark?: boolean;
  /** Tasarımda "Nasıl çalışır" sola, diğerleri ortaya hizalı */
  align?: 'center' | 'left';
  /** Üst başlık marka adını içeriyorsa 'en': büyük harfte Türkçe İ çıkmasın (KITISEL) */
  eyebrowLang?: string;
}) {
  return (
    <div
      className={cn(
        'flex max-w-2xl flex-col gap-3',
        align === 'center' ? 'mx-auto items-center text-center' : 'items-start text-left',
      )}
    >
      <span
        lang={eyebrowLang}
        className={cn(
          'text-sm font-semibold tracking-wide uppercase',
          onDark ? 'text-brand-light' : 'text-primary',
        )}
      >
        {eyebrow}
      </span>
      <Heading
        id={id}
        className={cn(
          'text-3xl tracking-tight sm:text-4xl lg:text-5xl',
          onDark ? 'text-night-foreground' : 'text-ink',
        )}
      >
        {title}
      </Heading>
      {body ? (
        <p className={cn('measure', onDark ? 'text-night-text' : 'text-ink-muted')}>{body}</p>
      ) : null}
    </div>
  );
}

/**
 * Paketler ve fiyatlar (ana sayfa ve /pricing). Fiyatlar `PLANS`'tan; iptal/iade politikası fiyatların
 * hemen altında tek cümle + politika linki (Bölüm 6).
 */
export function Pricing({
  locale,
  asPage = false,
  title,
  body,
}: {
  locale: string;
  asPage?: boolean;
  /** Ana sayfada farklı başlık ve alt satır (tasarım) */
  title?: ReactNode;
  body?: ReactNode;
}) {
  const { t } = useTranslation('marketing');
  // Fiyat sayfası başlığında vurgulu kısım: koyu bantta açık turuncu
  const heading = title ?? (
    <Trans
      t={t}
      i18nKey="pricing.title"
      components={{ accent: <span className={asPage ? 'text-brand-light' : 'text-primary'} /> }}
    />
  );
  const subtitle = body ?? t('pricing.body');
  const [billing, setBilling] = useState<BillingInterval>('monthly');
  const money = (cents: number) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(cents / 100);
  const featured: PlanCode = 'growth';
  const intervals = (
    <div
      className={cn('flex justify-center gap-2', asPage && 'mx-auto rounded-card bg-night-2 p-1')}
      role="group"
      aria-label={t('pricing.intervalLabel')}
    >
      {(['monthly', 'yearly'] as const).map((i) => (
        <Button
          key={i}
          variant={billing === i ? 'secondary' : 'ghost'}
          aria-pressed={billing === i}
          onClick={() => setBilling(i)}
          // Koyu bantta: seçili aralık tilki turuncusu, diğeri açık metin
          className={
            asPage
              ? billing === i
                ? 'border-transparent bg-brand text-night hover:bg-brand-light'
                : 'text-night-text hover:bg-night hover:text-night-foreground'
              : undefined
          }
        >
          {t(`pricing.${i}`)}
        </Button>
      ))}
    </div>
  );
  return (
    <section
      aria-labelledby="pricing"
      className={cn('flex w-full flex-col', !asPage && 'mx-auto max-w-6xl gap-8 px-4 py-16')}
    >
      {asPage ? (
        <div className="bg-night px-4 pt-16 pb-28">
          <div className="mx-auto flex max-w-6xl flex-col gap-8">
            <SectionHeading
              id="pricing"
              eyebrow={t('pricing.eyebrow')}
              title={heading}
              body={subtitle}
              as="h1"
              onDark
            />
            {intervals}
          </div>
        </div>
      ) : (
        <>
          <SectionHeading
            id="pricing"
            eyebrow={t('pricing.eyebrow')}
            title={heading}
            body={subtitle}
          />
          {intervals}
        </>
      )}
      <div
        className={cn(
          'flex flex-col gap-8',
          asPage && 'mx-auto -mt-20 w-full max-w-6xl px-4 pb-16',
        )}
      >
        <ul className="grid gap-6 md:grid-cols-3">
          {PLAN_CODES.map((code) => {
            const p = PLANS[code];
            const price =
              billing === 'monthly' ? p.priceCents.monthly : Math.round(p.priceCents.yearly / 12);
            return (
              <li key={code}>
                <Card
                  className={cn(
                    'flex h-full flex-col',
                    code === featured && 'border-2 border-primary bg-primary-soft',
                  )}
                >
                  <CardContent className="flex flex-1 flex-col gap-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-lg font-semibold text-ink">
                        {t(`pricing.plans.${code}.name`)}
                      </h3>
                      {code === featured ? (
                        <Badge tone="primary">{t('pricing.popular')}</Badge>
                      ) : null}
                    </div>
                    <p className="text-sm text-ink-muted">{t(`pricing.plans.${code}.for`)}</p>
                    <p className="flex flex-wrap items-baseline gap-x-1">
                      <span className="font-heading text-4xl font-bold text-ink">
                        {money(price)}
                      </span>
                      <span className="text-sm text-ink-muted">{t('pricing.perMonth')}</span>
                      <span className="text-xs text-ink-muted">{t('pricing.exVat')}</span>
                    </p>
                    {billing === 'yearly' ? (
                      <p className="-mt-3 text-xs text-ink-muted">
                        {t('pricing.billedYearly', { value: money(p.priceCents.yearly) })}
                      </p>
                    ) : null}
                    <ul className="flex flex-1 flex-col gap-2 text-sm text-ink">
                      {[
                        t('pricing.f.articles', { value: p.articlesPerMonth }),
                        t('pricing.f.sites', { value: p.sites }),
                        t('pricing.f.refreshes', { value: p.refreshesPerMonth }),
                        t('pricing.f.keywords', { value: p.trackedKeywords }),
                        p.contentLanguages === null
                          ? t('pricing.f.allLanguages')
                          : t('pricing.f.languages', { value: p.contentLanguages }),
                        t('pricing.f.team', { value: p.teamMembers }),
                        t('pricing.f.covers'),
                        ...(p.aiVisibility ? [t('pricing.f.aiVisibility')] : []),
                      ].map((line) => (
                        <li key={line} className="flex items-start gap-2">
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-growth-text"
                            aria-hidden
                          />
                          {line}
                        </li>
                      ))}
                    </ul>
                    {/* Öne çıkan paket dolu buton, diğerleri ember çerçeveli (tasarım) */}
                    <Button
                      asChild
                      variant={code === featured ? 'primary' : 'secondary'}
                      block
                      className={code === featured ? undefined : 'border-primary text-primary'}
                    >
                      <Link to={`/${locale}/signup`}>{t('pricing.start')}</Link>
                    </Button>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
        <p className="text-center text-sm text-ink-muted">
          {t('pricing.policy')}{' '}
          <Link
            to={`/${locale}/legal/refund`}
            className="font-medium text-primary underline-offset-2 hover:underline"
          >
            {t('pricing.policyLink')}
          </Link>
        </p>
      </div>
    </section>
  );
}

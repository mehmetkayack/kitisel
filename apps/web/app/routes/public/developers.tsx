import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { data } from 'react-router';
import { isLocale } from '@upvine/config';
import { Alert } from '@upvine/ui';
import type { Route } from './+types/developers';
import { headingId, LegalMarkdown, parseLegalMarkdown } from '../../components/legal/markdown';
import { developerGuideSource } from '../../developers/guide.server';
import { legalLanguage } from '../../legal/documents';
import { fixedT } from '../../lib/i18n';

export function loader({ params }: Route.LoaderArgs) {
  if (!isLocale(params.locale)) throw data(null, { status: 404 });
  const lang = legalLanguage(params.locale);
  return { source: developerGuideSource(lang), lang };
}

export function meta({ params }: Route.MetaArgs) {
  if (!isLocale(params.locale)) return [];
  const t = fixedT(params.locale, 'marketing');
  return [{ title: t('developers.metaTitle') }, { name: 'description', content: t('developers.metaDescription') }];
}

/**
 * Geliştirici rehberi: her yayın hedefinin (WordPress, Ghost, Shopify, Webflow, Wix) bağlantı adımları ve webhook
 * sözleşmesi (`docs/WEBHOOK.md` ile aynı; gövde veya imza değişirse ikisi de güncellenir). Türkçe ve İngilizce;
 * diğer dillerde İngilizce sürüm + not.
 */
export default function DevelopersPage({ params, loaderData }: Route.ComponentProps) {
  const { t } = useTranslation('marketing');
  const locale = params.locale;
  const blocks = useMemo(() => parseLegalMarkdown(loaderData.source), [loaderData.source]);
  const sections = blocks.filter((b) => b.type === 'h2').map((b) => b.lines[0]!);

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <article lang={loaderData.lang} className="flex min-w-0 flex-col gap-6">
        {loaderData.lang !== locale ? <Alert tone="info">{t('legal.englishOnly')}</Alert> : null}
        <LegalMarkdown blocks={blocks} locale={locale} anchors />
      </article>
      <nav aria-labelledby="developers-nav" className="flex flex-col gap-2 lg:sticky lg:top-6 lg:self-start">
        <h2 id="developers-nav" className="font-semibold text-ink">
          {t('developers.onThisPage')}
        </h2>
        <ul lang={loaderData.lang} className="flex flex-col">
          {sections.map((title) => (
            <li key={title}>
              <a
                href={`#${headingId(title)}`}
                className="inline-flex min-h-11 items-center rounded-control px-2 text-sm text-ink-muted hover:text-ink"
              >
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

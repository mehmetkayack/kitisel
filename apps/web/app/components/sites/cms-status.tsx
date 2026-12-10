import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SiteDto } from '@upvine/shared';
import { Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, RadioCards, toast } from '@upvine/ui';
import { useSiteMutations } from '../../lib/sites';

type CmsStatus = SiteDto['cmsStatus'];

/** Onaylanan yazı CMS'te taslak mı açılsın, planlanan tarihte mi yayınlansın (plan 1.7). Onaysız yayın seçeneği yok. */
export function CmsStatusRadio({ value, onChange }: { value: CmsStatus; onChange: (v: CmsStatus) => void }) {
  const { t } = useTranslation('sites');
  return (
    <RadioCards
      legend={t('publishing.mode')}
      value={value}
      onValueChange={(v) => onChange(v as CmsStatus)}
      columns={1}
      options={(['draft', 'publish'] as const).map((v) => ({
        value: v,
        label: t(`publishing.modes.${v}.label`),
        description: t(`publishing.modes.${v}.hint`),
      }))}
    />
  );
}

/** Ayarlar: kurulumdan sonra yayın şeklini değiştirme */
export function CmsStatusCard({ site }: { site: SiteDto }) {
  const { t } = useTranslation('sites');
  const { t: tCommon } = useTranslation('common');
  const { update } = useSiteMutations(site.id);
  const [value, setValue] = useState(site.cmsStatus);
  useEffect(() => setValue(site.cmsStatus), [site.cmsStatus]);

  const save = async () => {
    // Hata bildirimi useSiteMutations'ta
    await update.mutateAsync({ cmsStatus: value }).then(
      () => toast.success(t('cmsStatus.saved')),
      () => undefined,
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{t('cmsStatus.title')}</CardTitle>
        <CardDescription>{t('cmsStatus.body')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-ink-muted">{t('publishing.approvalNote')}</p>
        <CmsStatusRadio value={value} onChange={setValue} />
      </CardContent>
      <CardFooter>
        <Button variant="secondary" onClick={() => void save()} loading={update.isPending} disabled={value === site.cmsStatus}>
          {tCommon('actions.save')}
        </Button>
      </CardFooter>
    </Card>
  );
}

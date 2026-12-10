import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CreditCard, LockKeyhole, RefreshCw, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BillingOrderDto, DirectCardFormDto, SubscriptionDto } from '@upvine/shared';
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Dialog, DialogClose, DialogContent, Field, Input, toast } from '@upvine/ui';
import { api, ApiError } from '../../lib/api';
import { useFormatters } from '../../lib/sites';
import { transferAmount, useMoney } from './billing-ui';

/** Luhn denetimi: yanlış yazılmış kart numarası PayTR'ye gitmeden yakalanır */
export function luhnValid(digits: string): boolean {
  if (!/^\d{15,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

type CardField = 'cc_owner' | 'card_number' | 'expiry_month' | 'expiry_year' | 'cvv';

/**
 * Kartla abonelik: kart formu bizim sayfamızda ama doğal HTML formu olarak doğrudan PayTR'ye (`https://www.paytr.com/odeme`)
 * gönderilir; kart bilgisi Kitisel sunucusuna hiç gelmez, istemci kodu da bir yere göndermez. 3D Secure doğrulamasından
 * sonra PayTR `/app/billing?payment=...` adresine döner; paket ve kart kaydı imzalı bildirimle kesinleşir.
 */
export function DirectCardForm({ form, order, onBack }: { form: DirectCardFormDto; order: BillingOrderDto; onBack: () => void }) {
  const { t } = useTranslation('app');
  const money = useMoney();
  const ref = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Partial<Record<CardField, string>>>({});
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const el = e.currentTarget;
    const value = (name: CardField) => (el.elements.namedItem(name) as HTMLInputElement).value.trim();
    const number = value('card_number').replace(/\D/g, '');
    const month = Number(value('expiry_month'));
    const year = value('expiry_year');
    const next: Partial<Record<CardField, string>> = {};
    if (!value('cc_owner')) next.cc_owner = t('billing.direct.errors.owner');
    if (!luhnValid(number)) next.card_number = t('billing.direct.errors.number');
    if (!(month >= 1 && month <= 12)) next.expiry_month = t('billing.direct.errors.month');
    if (!/^\d{2}$/.test(year)) next.expiry_year = t('billing.direct.errors.year');
    if (!/^\d{3,4}$/.test(value('cvv'))) next.cvv = t('billing.direct.errors.cvv');
    setErrors(next);
    if (Object.keys(next).length > 0) {
      e.preventDefault();
      return;
    }
    // PayTR boşluksuz numara ve iki haneli ay ister
    (el.elements.namedItem('card_number') as HTMLInputElement).value = number;
    (el.elements.namedItem('expiry_month') as HTMLInputElement).value = String(month).padStart(2, '0');
    setSubmitting(true);
  };

  return (
    <Card>
      <form ref={ref} method="post" action={form.action} onSubmit={onSubmit} noValidate>
        {Object.entries(form.fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <CardHeader>
          <CardTitle as="h2" className="flex items-center gap-2">
            <LockKeyhole className="size-5 text-growth-text" aria-hidden />
            {t('billing.direct.title')}
          </CardTitle>
          <CardDescription>{t('billing.direct.body', { amount: transferAmount(order, money) })}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {order.testMode ? <Alert tone="warning" title={t('billing.test.title')}>{t('billing.direct.testCards')}</Alert> : null}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('billing.direct.owner')} error={errors.cc_owner} className="sm:col-span-2">
              <Input name="cc_owner" autoComplete="cc-name" maxLength={50} />
            </Field>
            <Field label={t('billing.direct.number')} error={errors.card_number} className="sm:col-span-2">
              <Input name="card_number" autoComplete="cc-number" inputMode="numeric" maxLength={23} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('billing.direct.month')} hint={t('billing.direct.monthHint')} error={errors.expiry_month}>
                <Input name="expiry_month" autoComplete="cc-exp-month" inputMode="numeric" maxLength={2} />
              </Field>
              <Field label={t('billing.direct.year')} hint={t('billing.direct.yearHint')} error={errors.expiry_year}>
                <Input name="expiry_year" autoComplete="cc-exp-year" inputMode="numeric" maxLength={2} />
              </Field>
            </div>
            <Field label={t('billing.direct.cvv')} error={errors.cvv}>
              <Input name="cvv" autoComplete="cc-csc" inputMode="numeric" maxLength={4} />
            </Field>
          </div>
          <p className="text-sm text-ink-muted">{t('billing.direct.storeNote')}</p>
        </CardContent>
        <CardFooter className="flex flex-col items-start gap-3">
          <Button type="submit" loading={submitting}>
            {t('billing.direct.submit', { amount: transferAmount(order, money) })}
          </Button>
          <p className="flex items-center gap-2 text-xs text-ink-muted">
            <LockKeyhole className="size-4 shrink-0" aria-hidden />
            {t('billing.direct.secure')}
          </p>
          <Button type="button" variant="ghost" onClick={onBack}>
            <ArrowLeft aria-hidden />
            {t('billing.card.back')}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

/** Kayıtlı kart ve otomatik yenileme: sonraki çekim, ek süre uyarısı, aç/kapat, kartı kaldır */
export function SubscriptionPanel({ data, canManage, cardTry, queryKey }: { data: SubscriptionDto; canManage: boolean; cardTry: boolean; queryKey: readonly unknown[] }) {
  const { t } = useTranslation('app');
  const fmt = useFormatters();
  const money = useMoney();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const onError = (err: unknown) => toast.error(err instanceof ApiError ? err.message : String(err));
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api<SubscriptionDto>('/billing/auto-renew', { method: 'PUT', body: { enabled } }),
    onSuccess: (s) => {
      void qc.invalidateQueries({ queryKey });
      toast.success(s.autoRenew ? t('billing.subscription.turnedOn') : t('billing.subscription.turnedOff'));
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api<SubscriptionDto>('/billing/card', { method: 'DELETE' }),
    onSuccess: () => {
      setConfirm(false);
      void qc.invalidateQueries({ queryKey });
      toast.success(t('billing.subscription.cardRemoved'));
    },
    onError,
  });

  if (!data.card) return null;
  const card = data.card;
  const expiry = card.expiryMonth && card.expiryYear ? `${card.expiryMonth.padStart(2, '0')}/${card.expiryYear.slice(-2)}` : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="flex flex-wrap items-center gap-2">
          <RefreshCw className="size-5 text-ink-muted" aria-hidden />
          {t('billing.subscription.title')}
          {data.autoRenew ? <Badge tone="success">{t('billing.subscription.on')}</Badge> : <Badge tone="neutral">{t('billing.subscription.off')}</Badge>}
        </CardTitle>
        <CardDescription>
          {data.autoRenew && data.nextChargeAt
            ? t('billing.subscription.next', {
                date: fmt.date(data.nextChargeAt),
                amount: data.nextChargeCents !== null ? money.usd(data.nextChargeCents) : '—',
              })
            : t('billing.subscription.offBody')}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {data.graceUntil ? (
          <Alert tone="warning" title={t('billing.subscription.failedTitle')}>
            {t('billing.subscription.failedBody', { date: fmt.date(data.graceUntil) })}
            {data.lastFailure ? <span className="mt-1 block text-sm">{t('billing.subscription.reason', { reason: data.lastFailure })}</span> : null}
          </Alert>
        ) : null}
        <p className="flex flex-wrap items-center gap-2 text-ink">
          <CreditCard className="size-5 text-ink-muted" aria-hidden />
          <span className="font-medium">{card.schema ?? t('billing.subscription.card')}</span>
          <span className="tabular-nums">•••• {card.last4}</span>
          {expiry ? <span className="text-sm text-ink-muted">{t('billing.subscription.expires', { date: expiry })}</span> : null}
          {card.bank ? <span className="text-sm text-ink-muted">· {card.bank}</span> : null}
        </p>
        {data.autoRenew && cardTry ? <p className="text-sm text-ink-muted">{t('billing.subscription.tryNote')}</p> : null}
        <p className="text-sm text-ink-muted">{t('billing.subscription.changeCard')}</p>
      </CardContent>
      {canManage ? (
        <CardFooter className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={toggle.isPending} onClick={() => toggle.mutate(!data.autoRenew)}>
            {data.autoRenew ? t('billing.subscription.turnOff') : t('billing.subscription.turnOn')}
          </Button>
          <Dialog open={confirm} onOpenChange={setConfirm}>
            <Button variant="ghost" onClick={() => setConfirm(true)}>
              <Trash2 aria-hidden />
              {t('billing.subscription.remove')}
            </Button>
            <DialogContent title={t('billing.subscription.removeTitle')} description={t('billing.subscription.removeBody')}>
              <div className="flex flex-wrap justify-end gap-2">
                <DialogClose asChild>
                  <Button variant="secondary">{t('billing.subscription.keep')}</Button>
                </DialogClose>
                <Button variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>
                  {t('billing.subscription.removeConfirm')}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </CardFooter>
      ) : null}
    </Card>
  );
}

import { z } from 'zod';

/** Karar motoru (docs/kitisel-gelistirme-plani.md 1.2–1.3): fırsat kartları ve "Bu hafta yapılacaklar". */

export const OPPORTUNITY_TYPES = ['striking_distance', 'low_ctr', 'decay', 'cannibalization', 'content_gap'] as const;
export type OpportunityTypeDto = (typeof OPPORTUNITY_TYPES)[number];

/** "Alakasız" sebepleri (eşik ayarı için; `locales/*\/sites.json > opportunities.dismiss`) */
export const OPPORTUNITY_DISMISS_REASONS = ['not_relevant', 'already_done', 'wrong_data', 'not_now', 'other'] as const;
export type OpportunityDismissReason = (typeof OPPORTUNITY_DISMISS_REASONS)[number];

/** "Bu hafta yapılacaklar" ekranında en fazla bu kadar aksiyon */
export const WEEKLY_ACTIONS_LIMIT = 5;
/** "Sonra" denince kart bu kadar gün gizlenir */
export const OPPORTUNITY_SNOOZE_DAYS = 7;

export const opportunityActionSchema = z.discriminatedUnion('action', [
  /** "Yap": akış açıldı (sadece ölçüm; durum değişmez) */
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('snooze') }),
  z.object({ action: z.literal('dismiss'), reason: z.enum(OPPORTUNITY_DISMISS_REASONS) }),
  z.object({ action: z.literal('done') }),
  /** Yanlışlıkla kapatılanı geri açar */
  z.object({ action: z.literal('reopen') }),
]);
export type OpportunityActionInput = z.infer<typeof opportunityActionSchema>;

export interface OpportunityQueryDto {
  query: string;
  impressions?: number;
  clicks?: number;
  position?: number | null;
  previousPosition?: number;
  ctr?: number;
  expectedCtr?: number;
  ownCurve?: boolean;
  gain?: number;
  clicksLost?: number;
  page?: string;
}

export interface OpportunityPageDto {
  page: string;
  impressions: number;
  clicks: number;
  share: number;
  position: number;
}

export interface OpportunityDto {
  id: string;
  type: OpportunityTypeDto;
  page: string | null;
  query: string | null;
  /** Tahmini ek tıklama / ay (tahmindir; ölçülen değer değil) */
  estimatedClicks: number;
  /** 1 (başlık değişikliği) … 5 (birleştirme) */
  effort: number;
  confidence: number;
  score: number;
  status: 'open' | 'snoozed' | 'dismissed' | 'done' | 'expired';
  doneAt: string | null;
  /** Kanıt ("Neden bunu görüyorum?"): türüne göre alanlar */
  evidence: {
    queries?: OpportunityQueryDto[];
    pages?: OpportunityPageDto[];
    impressions?: number;
    clicks?: number;
    previousClicks?: number;
    change?: number;
    position?: number | null;
    previousPosition?: number;
    seasonal?: boolean;
    lastYearChange?: number | null;
    thresholds: Record<string, number>;
  };
  /** Bu sayfa sitenin bağlı CMS'inde bilinen bir yazı mı (yenileme önerisi açılabilir) */
  postId: string | null;
}

export type OpportunitiesState =
  /** Search Console bağlı değil ya da mülk seçilmedi */
  | 'not_connected'
  /** İlk eşitleme/hesap sürüyor */
  | 'syncing'
  /** Gösterim çok az: analiz anlamlı değil */
  | 'insufficient_data'
  | 'ready';

export interface OpportunitiesDto {
  state: OpportunitiesState;
  /** Son hesap zamanı */
  computedAt: string | null;
  /** Veri penceresi (son 28 gün) */
  period: { from: string; to: string } | null;
  /** 16 aylık geçmiş tamamlandı mı (mevsimsellik bundan sonra) */
  historyReady: boolean;
  /** Öncelik sırasıyla en fazla `WEEKLY_ACTIONS_LIMIT` */
  items: OpportunityDto[];
  /** Açık kart sayısı (gösterilenler dahil) */
  openCount: number;
  /** Tamamlanan aksiyon sayısı (etki takibine düşen) */
  doneCount: number;
}

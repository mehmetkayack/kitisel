/** Etki takibi (docs/kitisel-gelistirme-plani.md 1.6): rakamlar sadece Search Console verisinden. */

export const IMPACT_ACTION_KINDS = ['opportunity', 'article', 'refresh'] as const;
export type ImpactActionKind = (typeof IMPACT_ACTION_KINDS)[number];

export interface ImpactPeriodDto {
  clicks: number;
  impressions: number;
  /** 0-1; gösterim yoksa null */
  ctr: number | null;
  position: number | null;
}

export interface ImpactWindowDto {
  /** Değişiklikten sonraki gün sayısı (28 / 60 / 90) */
  days: number;
  status: 'ready' | 'measuring';
  remainingDays: number;
  before: ImpactPeriodDto;
  after: ImpactPeriodDto;
  /** Sayfa dışı site trafiğinin değişimi (1 = aynı) */
  siteFactor: number;
  /** 28 günlük (aylık) tıklama hızı: gerçekleşen, site trendine göre beklenen, fark */
  monthlyClicks: number;
  expectedMonthlyClicks: number;
  monthlyGain: number;
  rawMonthlyChange: number;
}

export interface ImpactItemDto {
  id: string;
  kind: ImpactActionKind;
  /** Fırsat kartından geldiyse kartın türü */
  opportunityType: string | null;
  title: string;
  page: string;
  doneAt: string;
  /** `no_baseline`: değişiklikten önceki 28 günün Search Console verisi yok */
  status: 'ready' | 'measuring' | 'no_baseline';
  /** İlk ölçümün (28 gün) dolmasına kalan gün */
  remainingDays: number;
  /** Tamamlanmış en uzun pencere */
  best: ImpactWindowDto | null;
  windows: ImpactWindowDto[];
}

export interface ImpactDto {
  state: 'not_connected' | 'syncing' | 'ready';
  /** Search Console verisinin son günü */
  latestDate: string | null;
  summary: {
    /** Ölçümü tamamlanan değişiklik sayısı */
    measured: number;
    measuring: number;
    /** Ölçülenlerin toplam aylık tıklama farkı (site geneline göre normalize) */
    monthlyGain: number;
    /** Sıradaki ölçümün dolmasına kalan gün */
    nextReadyInDays: number | null;
  };
  items: ImpactItemDto[];
}

/** Grafik: değişiklikten 28 gün öncesinden en fazla 90 gün sonrasına sayfanın günlük tıklaması */
export interface ImpactSeriesDto {
  doneDate: string;
  points: { date: string; clicks: number; impressions: number }[];
}

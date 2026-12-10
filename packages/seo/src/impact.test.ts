import { describe, expect, it } from 'vitest';
import { addDays, measureImpact, pageUrlVariants } from './impact';
import type { DailyMetric } from './impact';

const DONE = '2026-06-01';

/** `from`dan itibaren `days` gün, her gün aynı değer */
function series(from: string, days: number, clicks: number, impressions = clicks * 20, position = 8): DailyMetric[] {
  return Array.from({ length: days }, (_, i) => ({ date: addDays(from, i), clicks, impressions, position }));
}

describe('measureImpact', () => {
  it('önceki 28 gün ile sonraki pencereler; site trendi sabitse kazanç = ham değişim', () => {
    const page = [...series(addDays(DONE, -28), 28, 2), ...series(addDays(DONE, 1), 90, 5)];
    const site = [...series(addDays(DONE, -28), 28, 12), ...series(addDays(DONE, 1), 90, 15)]; // sayfa dışı 10/gün sabit
    const r = measureImpact({ doneDate: DONE, page, site, latestDate: addDays(DONE, 95), earliestDate: '2025-01-01', isNew: false });
    expect(r.status).toBe('ready');
    expect(r.windows.map((w) => w.status)).toEqual(['ready', 'ready', 'ready']);
    expect(r.best?.days).toBe(90);
    expect(r.best).toMatchObject({ siteFactor: 1, monthlyClicks: 140, expectedMonthlyClicks: 56, monthlyGain: 84, rawMonthlyChange: 84 });
    expect(r.best!.before).toMatchObject({ clicks: 56, position: 8 });
  });

  it('site geneli %50 düştüyse sayfanın yerinde sayması göreli kazançtır', () => {
    const page = [...series(addDays(DONE, -28), 28, 4), ...series(addDays(DONE, 1), 28, 4)];
    const site = [...series(addDays(DONE, -28), 28, 24), ...series(addDays(DONE, 1), 28, 14)]; // sayfa dışı 20 → 10
    const r = measureImpact({ doneDate: DONE, page, site, latestDate: addDays(DONE, 28), earliestDate: '2025-01-01', isNew: false });
    const w = r.windows[0]!;
    expect(w).toMatchObject({ status: 'ready', siteFactor: 0.5, monthlyClicks: 112, expectedMonthlyClicks: 56, monthlyGain: 56, rawMonthlyChange: 0 });
    // 60 ve 90 gün henüz dolmadı
    expect(r.windows.slice(1).map((x) => [x.status, x.remainingDays])).toEqual([
      ['measuring', 32],
      ['measuring', 62],
    ]);
    expect(r.best?.days).toBe(28);
  });

  it('28 gün dolmadıysa "ölçülüyor, X gün kaldı"', () => {
    const r = measureImpact({ doneDate: DONE, page: series(addDays(DONE, -28), 38, 3), site: series(addDays(DONE, -28), 38, 9), latestDate: addDays(DONE, 9), earliestDate: '2025-01-01', isNew: false });
    expect(r.status).toBe('measuring');
    expect(r.best).toBeNull();
    expect(r.windows[0]).toMatchObject({ status: 'measuring', remainingDays: 19 });
  });

  it('yeni yazıda önceki dönem 0; Search Console geçmişi kısaysa var olan sayfa için ölçüm yok', () => {
    const fresh = measureImpact({ doneDate: DONE, page: series(addDays(DONE, 1), 28, 3), site: series(addDays(DONE, -28), 56, 10), latestDate: addDays(DONE, 30), earliestDate: addDays(DONE, -10), isNew: true });
    expect(fresh.status).toBe('ready');
    expect(fresh.best).toMatchObject({ before: { clicks: 0, position: null }, monthlyClicks: 84, expectedMonthlyClicks: 0, monthlyGain: 84 });

    const short = measureImpact({ doneDate: DONE, page: series(addDays(DONE, -10), 40, 3), site: [], latestDate: addDays(DONE, 30), earliestDate: addDays(DONE, -10), isNew: false });
    expect(short.status).toBe('no_baseline');
    expect(short.best).toBeNull();
  });
});

describe('pageUrlVariants', () => {
  it('şema, www ve sondaki eğik çizgi varyantları', () => {
    const v = pageUrlVariants('https://www.klinik.example/implant/');
    expect(v).toHaveLength(8);
    expect(v).toContain('http://klinik.example/implant');
    expect(v).toContain('https://www.klinik.example/implant/');
    expect(pageUrlVariants('https://klinik.example/a?x=1')).toEqual(['https://klinik.example/a?x=1']);
  });
});

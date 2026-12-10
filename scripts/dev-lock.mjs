// Web dev sunucusunun `.dev-running` kilidi (web-dev.mjs yazar, web-typegen.mjs okur).
// Sadece "PID yaşıyor mu" yetmez: Windows ölen sürecin numarasını başka bir sürece (ör. Teams) verebiliyor
// ve kalıntı kilit "sunucu zaten çalışıyor" hatası veriyordu. Sunucu kilidin zamanını düzenli tazeler
// (nabız); tazelenmeyen kilit, PID yaşasa bile kalıntıdır.
import { existsSync, readFileSync, statSync, utimesSync } from 'node:fs';

export const LOCK = '.dev-running';
export const HEARTBEAT_MS = 10_000;
const STALE_MS = 30_000;

/** Kilidi tutan canlı dev sunucusunun PID'i; yoksa ya da kilit kalıntıysa null. */
export function lockHolder() {
  if (!existsSync(LOCK)) return null;
  try {
    if (Date.now() - statSync(LOCK).mtimeMs > STALE_MS) return null;
    const pid = Number(readFileSync(LOCK, 'utf8'));
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

/** Kilidin zamanını tazeler (dev sunucusu açıkken düzenli çağrılır). */
export function touchLock() {
  try {
    const now = new Date();
    utimesSync(LOCK, now, now);
  } catch {
    // Kilit silinmişse sorun değil: sunucu çıkarken kendi kilidini siler.
  }
}

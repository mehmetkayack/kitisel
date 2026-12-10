import { loadEnv } from '@upvine/config/env';
import { connectDb, gscConnectionsRepository, gscMetricsRepository, impactActionsRepository, opportunitiesRepository, Site, withoutTenantGuard } from '@upvine/db';
import type { OpportunityInputRow } from '@upvine/db';
import { encryptJson } from '@upvine/publishers';
import { E2E_DATABASE, E2E_ENCRYPTION_KEY } from './env';

/**
 * E2E veritabanına doğrudan veri yazar: Google OAuth tarayıcıda taklit edilemediği için Search Console
 * bağlantısı ve hesaplanmış fırsatlar burada kurulur (worker'ın hesabı ayrıca birim/entegrasyon testli).
 */
let sequelize: ReturnType<typeof connectDb> | null = null;
function db() {
  sequelize ??= connectDb(loadEnv(), { database: E2E_DATABASE });
  return sequelize;
}

export async function closeDb(): Promise<void> {
  await sequelize?.close();
  sequelize = null;
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** En son eklenen `domain` sitesine eşitlenmiş görünen Search Console bağlantısı */
async function connectGsc(domain: string): Promise<{ orgId: string; siteId: string }> {
  db();
  const site = await withoutTenantGuard(() => Site.findOne({ where: { domain }, order: [['createdAt', 'DESC']] }));
  if (!site) throw new Error(`site yok: ${domain}`);
  const orgId = site.organizationId;
  await gscConnectionsRepository.save(orgId, site.id, {
    googleEmail: 'sahip@klinik.example',
    property: `sc-domain:${domain}`,
    properties: [`sc-domain:${domain}`],
    ...encryptJson({ refreshToken: 'e2e' }, E2E_ENCRYPTION_KEY, 1),
  });
  // Eşitlenmiş görünür: dakikalık tick yeni eşitleme başlatmaz (sahte kartlar korunur)
  await gscConnectionsRepository.update(orgId, site.id, { syncStatus: 'done', lastSyncedAt: new Date(), opportunitiesAt: new Date() });
  return { orgId, siteId: site.id };
}

/** Search Console bağlantısı + son 28 günün toplamları + fırsat kartları. */
export async function seedOpportunities(domain: string, cards: OpportunityInputRow[]): Promise<void> {
  const { orgId, siteId } = await connectGsc(domain);
  await gscMetricsRepository.upsertMany(
    orgId,
    siteId,
    Array.from({ length: 28 }, (_, i) => ({ date: day(-3 - i), page: '', query: '', clicks: 40, impressions: 2000, ctr: 0.02, position: 12 })),
  );
  await opportunitiesRepository.sync(orgId, siteId, cards);
}

/**
 * Etki takibi: 130 günlük Search Console verisi; /implant sayfası 70 gün önceki güncellemeden önce günde 2,
 * sonra 5 tıklama (sitenin geri kalanı sabit 10). İkincisi 10 gün önce yayınlanan, ölçümü süren yeni yazı.
 */
export async function seedImpact(domain: string): Promise<void> {
  const { orgId, siteId } = await connectGsc(domain);
  const page = `https://${domain}/implant`;
  const days = Array.from({ length: 130 }, (_, i) => -3 - i);
  const pageClicks = (offset: number) => (offset < -70 ? 2 : offset > -70 ? 5 : 0);
  await gscMetricsRepository.upsertPageDaily(orgId, siteId, days.map((o) => ({ date: day(o), page, clicks: pageClicks(o), impressions: 100, ctr: 0.05, position: 6 })));
  await gscMetricsRepository.upsertMany(orgId, siteId, days.map((o) => ({ date: day(o), page: '', query: '', clicks: 10 + pageClicks(o), impressions: 1000, ctr: 0.01, position: 12 })));
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000);
  await impactActionsRepository.record(orgId, siteId, { kind: 'refresh', sourceId: '00000000-0000-7000-8000-00000000e2e1', title: 'İmplant tedavisi rehberi', page: `${page}/`, doneAt: ago(70) });
  await impactActionsRepository.record(orgId, siteId, { kind: 'article', sourceId: '00000000-0000-7000-8000-00000000e2e2', title: 'İmplant sonrası beslenme', page: `https://${domain}/blog/implant-sonrasi-beslenme`, doneAt: ago(10) });
}

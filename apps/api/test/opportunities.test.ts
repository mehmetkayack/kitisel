import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { existingPagesRepository, gscConnectionsRepository, gscMetricsRepository, opportunitiesRepository, ProductEvent, withoutTenantGuard } from '@upvine/db';
import { encryptJson } from '@upvine/publishers';
import type { AuthResponse, OpportunitiesDto, OpportunityDto, SiteDto } from '@upvine/shared';
import { createTestContext } from './helpers';

const KEY = Buffer.alloc(32, 3).toString('base64');
const ctx = createTestContext({ ENCRYPTION_KEY: KEY });
const api = () => request(ctx.app);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function setup() {
  const user = (await api().post('/api/v1/auth/signup').send({ email: `u${Date.now()}${Math.random()}@example.com`, name: 'Test', password: 'long-enough-password' }).expect(201)).body as AuthResponse;
  const orgId = user.user.organizations[0]!.id;
  const site = (await api().post('/api/v1/sites').set(auth(user.accessToken)).send({ url: 'klinik.example' }).expect(201)).body as SiteDto;
  return { token: user.accessToken, orgId, siteId: site.id };
}

async function connect(orgId: string, siteId: string, patch: Parameters<typeof gscConnectionsRepository.update>[2] = {}) {
  await gscConnectionsRepository.save(orgId, siteId, { googleEmail: 'a@b.c', property: 'sc-domain:klinik.example', properties: ['sc-domain:klinik.example'], ...encryptJson({ refreshToken: 'r' }, KEY, 1) });
  await gscConnectionsRepository.update(orgId, siteId, { syncStatus: 'done', ...patch });
}

const card = (key: string, score: number, page: string | null = `https://klinik.example/${key}`) => ({
  type: 'striking_distance' as const,
  key,
  page,
  query: `${key} sorgusu`,
  data: { queries: [{ query: `${key} sorgusu`, impressions: 500, position: 7 }], thresholds: { minPosition: 4 } },
  estimatedClicks: Math.round(score * 2),
  effort: 2,
  confidence: 0.8,
  score,
});

const list = async (token: string, siteId: string) => (await api().get(`/api/v1/sites/${siteId}/opportunities`).set(auth(token)).expect(200)).body as OpportunitiesDto;
const act = (token: string, siteId: string, id: string, body: object) => api().post(`/api/v1/sites/${siteId}/opportunities/${id}`).set(auth(token)).send(body);
const events = (name: string, orgId: string) => withoutTenantGuard(() => ProductEvent.findAll({ where: { name, organizationId: orgId } }));

beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe('Bu hafta yapılacaklar', () => {
  it('bağlantı yoksa / eşitleme sürerken / veri azsa durum söylenir, boş liste döner', async () => {
    const { token, orgId, siteId } = await setup();
    expect(await list(token, siteId)).toMatchObject({ state: 'not_connected', items: [] });
    await connect(orgId, siteId, { syncStatus: 'running', syncStartedAt: new Date() });
    expect((await list(token, siteId)).state).toBe('syncing');
    // Hesaplandı ama kart yok ve gösterim çok az
    await gscConnectionsRepository.update(orgId, siteId, { syncStatus: 'done', opportunitiesAt: new Date() });
    await gscMetricsRepository.upsertMany(orgId, siteId, [{ date: '2026-11-10', page: '', query: '', clicks: 1, impressions: 20, ctr: 0.05, position: 9 }]);
    expect(await list(token, siteId)).toMatchObject({ state: 'insufficient_data', items: [], period: { from: '2026-10-14', to: '2026-11-10' } });
  });

  it('en fazla 5 kart, skora göre; CMS yazısıyla eşleşen sayfada yenileme açılabilir; ilk listede aktivasyon olayı bir kez', async () => {
    const { token, orgId, siteId } = await setup();
    await connect(orgId, siteId, { opportunitiesAt: new Date() });
    await opportunitiesRepository.sync(orgId, siteId, [1, 9, 3, 7, 5, 2, 8].map((n) => card(`k${n}`, n)));
    await existingPagesRepository.replaceCmsPosts(orgId, siteId, [
      { url: 'https://www.klinik.example/k9/', title: 'K9', h1: null, description: null, statusCode: 200, wordCount: 500, remoteId: '9', publishedAt: null, modifiedAt: null, seoScore: 50, issues: [], metrics: {} },
    ]);

    const dto = await list(token, siteId);
    expect(dto.state).toBe('ready');
    expect(dto.items.map((i) => i.query)).toEqual(['k9 sorgusu', 'k8 sorgusu', 'k7 sorgusu', 'k5 sorgusu', 'k3 sorgusu']);
    expect(dto.openCount).toBe(7);
    expect(dto.items[0]!.postId).not.toBeNull();
    expect(dto.items[1]!.postId).toBeNull();
    expect(dto.items[0]!.evidence).toMatchObject({ thresholds: { minPosition: 4 } });
    await list(token, siteId);
    expect(await events('first_insights_viewed', orgId)).toHaveLength(1);
  });

  it('Sonra 7 gün gizler, Alakasız sebebiyle kapatır, Yaptım tamamlar; yeniden hesapta kullanıcının kararı korunur', async () => {
    const { token, orgId, siteId } = await setup();
    await connect(orgId, siteId, { opportunitiesAt: new Date() });
    const cards = [card('a', 5), card('b', 4), card('c', 3), card('d', 2)];
    await opportunitiesRepository.sync(orgId, siteId, cards);
    const [a, b, c] = (await list(token, siteId)).items as OpportunityDto[];

    await act(token, siteId, a!.id, { action: 'start' }).expect(200);
    expect((await act(token, siteId, a!.id, { action: 'snooze' }).expect(200)).body.status).toBe('snoozed');
    await act(token, siteId, b!.id, { action: 'dismiss' }).expect(400); // sebep zorunlu
    expect((await act(token, siteId, b!.id, { action: 'dismiss', reason: 'not_relevant' }).expect(200)).body.status).toBe('dismissed');
    const done = (await act(token, siteId, c!.id, { action: 'done' }).expect(200)).body as OpportunityDto;
    expect(done.status).toBe('done');
    expect(done.doneAt).not.toBeNull();

    let dto = await list(token, siteId);
    expect(dto.items.map((i) => i.query)).toEqual(['d sorgusu']);
    expect(dto.doneCount).toBe(1);

    // Yeniden hesap: hepsi yine bulunuyor, "d" artık yok → süresi doldu; kararlar korunur
    await opportunitiesRepository.sync(orgId, siteId, [card('a', 5), card('b', 4), card('c', 3)]);
    dto = await list(token, siteId);
    expect(dto.items).toEqual([]);
    // "Sonra"nın süresi geçince kart geri gelir
    const inEightDays = new Date(Date.now() + 8 * 86_400_000);
    await opportunitiesRepository.sync(orgId, siteId, [card('a', 5), card('b', 4), card('c', 3)], inEightDays);
    expect((await opportunitiesRepository.open(orgId, siteId, inEightDays)).map((o) => o.query)).toEqual(['a sorgusu']);

    expect((await events('action_clicked', orgId)).map((e) => e.props)).toEqual([{ type: 'striking_distance', estimatedClicks: 10 }]);
    expect((await events('action_dismissed', orgId))[0]!.props).toMatchObject({ reason: 'not_relevant' });
    expect(await events('action_completed', orgId)).toHaveLength(1);
    expect(await events('signup', orgId)).toHaveLength(1);
  });

  it('başka organizasyonun fırsatına dokunulamaz; görüntüleyici karar veremez', async () => {
    const owner = await setup();
    await connect(owner.orgId, owner.siteId, { opportunitiesAt: new Date() });
    await opportunitiesRepository.sync(owner.orgId, owner.siteId, [card('a', 5)]);
    const [item] = (await list(owner.token, owner.siteId)).items;
    const other = await setup();
    await act(other.token, other.siteId, item!.id, { action: 'done' }).expect(404);
    await api().get(`/api/v1/sites/${owner.siteId}/opportunities`).set(auth(other.token)).expect(404);
  });
});

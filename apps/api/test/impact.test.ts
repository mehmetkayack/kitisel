import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { gscConnectionsRepository, gscMetricsRepository, impactActionsRepository, opportunitiesRepository } from '@upvine/db';
import { encryptJson } from '@upvine/publishers';
import { addDays } from '@upvine/seo';
import type { AuthResponse, ImpactDto, ImpactSeriesDto, OpportunitiesDto, SiteDto } from '@upvine/shared';
import { createTestContext } from './helpers';

const KEY = Buffer.alloc(32, 3).toString('base64');
const ctx = createTestContext({ ENCRYPTION_KEY: KEY });
const api = () => request(ctx.app);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const DONE = '2026-08-01';
const START = addDays(DONE, -60);
const LATEST = addDays(DONE, 70); // 28 ve 60 gün doldu, 90 gün dolmadı
const PAGE = 'https://klinik.example/implant/';

async function setup() {
  const user = (await api().post('/api/v1/auth/signup').send({ email: `u${Date.now()}${Math.random()}@example.com`, name: 'Test', password: 'long-enough-password' }).expect(201)).body as AuthResponse;
  const orgId = user.user.organizations[0]!.id;
  const site = (await api().post('/api/v1/sites').set(auth(user.accessToken)).send({ url: 'klinik.example' }).expect(201)).body as SiteDto;
  return { token: user.accessToken, orgId, siteId: site.id };
}

/** Search Console: sayfa önce 2, sonra 5 tıklama/gün; sayfa dışı site trafiği 10/gün sabit */
async function seedGsc(orgId: string, siteId: string) {
  await gscConnectionsRepository.save(orgId, siteId, { googleEmail: 'a@b.c', property: 'sc-domain:klinik.example', properties: ['sc-domain:klinik.example'], ...encryptJson({ refreshToken: 'r' }, KEY, 1) });
  await gscConnectionsRepository.update(orgId, siteId, { syncStatus: 'done', lastSyncedAt: new Date() });
  const days = Array.from({ length: 131 }, (_, i) => addDays(START, i));
  const pageClicks = (d: string) => (d < DONE ? 2 : d > DONE ? 5 : 0);
  // Search Console adresi sondaki eğik çizgisiz raporluyor: varyant eşleşmesi
  await gscMetricsRepository.upsertPageDaily(orgId, siteId, days.map((date) => ({ date, page: 'https://klinik.example/implant', clicks: pageClicks(date), impressions: 100, ctr: 0.05, position: 6 })));
  await gscMetricsRepository.upsertMany(orgId, siteId, days.map((date) => ({ date, page: '', query: '', clicks: 10 + pageClicks(date), impressions: 1000, ctr: 0.01, position: 12 })));
}

const list = async (token: string, siteId: string) => (await api().get(`/api/v1/sites/${siteId}/impact`).set(auth(token)).expect(200)).body as ImpactDto;

beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe('Etki takibi', () => {
  it('Search Console bağlı değilse durum söylenir; aksiyon yoksa boş liste', async () => {
    const { token, orgId, siteId } = await setup();
    expect(await list(token, siteId)).toMatchObject({ state: 'not_connected', items: [] });
    await seedGsc(orgId, siteId);
    expect(await list(token, siteId)).toMatchObject({ state: 'ready', latestDate: LATEST, items: [], summary: { measured: 0, measuring: 0, monthlyGain: 0 } });
  });

  it('önce/sonra karşılaştırması, site geneline göre normalize; ölçülen ve ölçülmekte olan ayrı', async () => {
    const { token, orgId, siteId } = await setup();
    await seedGsc(orgId, siteId);
    await impactActionsRepository.record(orgId, siteId, { kind: 'refresh', sourceId: '00000000-0000-7000-8000-000000000001', title: 'İmplant rehberi', page: PAGE, doneAt: new Date(`${DONE}T09:00:00Z`) });
    await impactActionsRepository.record(orgId, siteId, { kind: 'article', sourceId: '00000000-0000-7000-8000-000000000002', title: 'Yeni yazı', page: 'https://klinik.example/yeni', doneAt: new Date(`${addDays(LATEST, -5)}T09:00:00Z`) });

    const dto = await list(token, siteId);
    expect(dto.summary).toEqual({ measured: 1, measuring: 1, monthlyGain: 84, nextReadyInDays: 23 });
    const [fresh, refresh] = dto.items;
    expect(fresh).toMatchObject({ kind: 'article', status: 'measuring', remainingDays: 23, best: null });
    expect(refresh).toMatchObject({ kind: 'refresh', status: 'ready', best: { days: 60, siteFactor: 1, monthlyClicks: 140, expectedMonthlyClicks: 56, monthlyGain: 84 } });
    expect(refresh!.windows.map((w) => [w.days, w.status])).toEqual([
      [28, 'ready'],
      [60, 'ready'],
      [90, 'measuring'],
    ]);
    expect(refresh!.best!.before).toMatchObject({ clicks: 56, impressions: 2800, position: 6 });

    const series = (await api().get(`/api/v1/sites/${siteId}/impact/${refresh!.id}/series`).set(auth(token)).expect(200)).body as ImpactSeriesDto;
    expect(series.doneDate).toBe(DONE);
    expect(series.points).toHaveLength(28 + 1 + 70);
    expect(series.points[0]).toEqual({ date: addDays(DONE, -28), clicks: 2, impressions: 100 });
    expect(series.points.at(-1)).toEqual({ date: LATEST, clicks: 5, impressions: 100 });
  });

  it('fırsat kartında "Yaptım" aksiyon yazar, yeniden açınca silinir', async () => {
    const { token, orgId, siteId } = await setup();
    await seedGsc(orgId, siteId);
    await gscConnectionsRepository.update(orgId, siteId, { opportunitiesAt: new Date() });
    await opportunitiesRepository.sync(orgId, siteId, [
      { type: 'low_ctr', key: PAGE, page: PAGE, query: 'implant fiyatları', data: {}, estimatedClicks: 30, effort: 1, confidence: 0.9, score: 27 },
      { type: 'content_gap', key: 'gap', page: null, query: 'implant mi köprü mü', data: {}, estimatedClicks: 20, effort: 4, confidence: 0.6, score: 3 },
    ]);
    const [card, gap] = ((await api().get(`/api/v1/sites/${siteId}/opportunities`).set(auth(token)).expect(200)).body as OpportunitiesDto).items;
    await api().post(`/api/v1/sites/${siteId}/opportunities/${card!.id}`).set(auth(token)).send({ action: 'done' }).expect(200);
    await api().post(`/api/v1/sites/${siteId}/opportunities/${gap!.id}`).set(auth(token)).send({ action: 'done' }).expect(200);
    // Sayfası olmayan içerik boşluğu ölçülmez (yazı yayınlanınca ölçülür)
    let dto = await list(token, siteId);
    expect(dto.items).toHaveLength(1);
    expect(dto.items[0]).toMatchObject({ kind: 'opportunity', opportunityType: 'low_ctr', title: 'implant fiyatları', page: PAGE, status: 'measuring' });

    await api().post(`/api/v1/sites/${siteId}/opportunities/${card!.id}`).set(auth(token)).send({ action: 'reopen' }).expect(200);
    dto = await list(token, siteId);
    expect(dto.items).toEqual([]);
  });

  it('başka organizasyonun aksiyonu görülemez', async () => {
    const owner = await setup();
    await seedGsc(owner.orgId, owner.siteId);
    await impactActionsRepository.record(owner.orgId, owner.siteId, { kind: 'refresh', sourceId: '00000000-0000-7000-8000-000000000003', title: 'x', page: PAGE, doneAt: new Date(`${DONE}T09:00:00Z`) });
    const [item] = (await list(owner.token, owner.siteId)).items;
    const other = await setup();
    await api().get(`/api/v1/sites/${owner.siteId}/impact`).set(auth(other.token)).expect(404);
    await api().get(`/api/v1/sites/${other.siteId}/impact/${item!.id}/series`).set(auth(other.token)).expect(404);
  });
});

import { DataTypes } from 'sequelize';
import type { Migration } from './types';
import { fk, id, tableOptions, timestamps } from './types';

const OPPORTUNITY_TYPES = ['striking_distance', 'low_ctr', 'decay', 'cannibalization', 'content_gap'] as const;

/**
 * Karar motoru (docs/kitisel-gelistirme-plani.md, Faz 1):
 * - `gsc_page_daily`: sayfa başına günlük toplam (anonim sorgular dahil; 16 ay). Düşüş, mevsimsellik ve etki takibi bundan.
 * - `gsc_sync_runs`: her eşitleme turu (başlangıç, bitiş, satır, hata).
 * - `gsc_connections.backfilled_at`: 16 aylık geçmiş tamamlandı mı.
 * - `opportunities`: fırsat kartları; kullanıcı durumu (sonra, alakasız, yapıldı) yeniden hesapta korunur.
 * - `product_events`: ürün analitiği olayları (aktivasyon, geri dönüş, dönüşüm).
 */
export const migration: Migration = {
  name: '2026_11_18_0020_decision_engine',
  async up({ context: qi }) {
    await qi.createTable('gsc_page_daily', {
      id: id(),
      organization_id: fk('organizations', 'CASCADE'),
      site_id: fk('sites', 'CASCADE'),
      date: { type: DataTypes.DATEONLY, allowNull: false },
      page: { type: DataTypes.STRING(2048), allowNull: false },
      page_hash: { type: DataTypes.CHAR(16), allowNull: false },
      clicks: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      impressions: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      ctr: { type: DataTypes.DECIMAL(6, 4), allowNull: false },
      position: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
      ...timestamps(),
    }, tableOptions);
    await qi.addIndex('gsc_page_daily', ['site_id', 'date', 'page_hash'], { unique: true, name: 'gsc_page_daily_unique' });
    await qi.addIndex('gsc_page_daily', ['site_id', 'page_hash', 'date']);
    await qi.addIndex('gsc_page_daily', ['organization_id']);

    await qi.createTable('gsc_sync_runs', {
      id: id(),
      organization_id: fk('organizations', 'CASCADE'),
      site_id: fk('sites', 'CASCADE'),
      kind: { type: DataTypes.ENUM('initial', 'daily', 'backfill'), allowNull: false },
      status: { type: DataTypes.ENUM('running', 'done', 'failed'), allowNull: false, defaultValue: 'running' },
      from_date: { type: DataTypes.DATEONLY, allowNull: false },
      to_date: { type: DataTypes.DATEONLY, allowNull: false },
      rows: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      error: { type: DataTypes.STRING(40), allowNull: true },
      started_at: { type: DataTypes.DATE, allowNull: false },
      finished_at: { type: DataTypes.DATE, allowNull: true },
      ...timestamps(),
    }, tableOptions);
    await qi.addIndex('gsc_sync_runs', ['site_id', 'started_at']);
    await qi.addIndex('gsc_sync_runs', ['organization_id']);

    await qi.addColumn('gsc_connections', 'backfilled_at', { type: DataTypes.DATE, allowNull: true });
    await qi.addColumn('gsc_connections', 'opportunities_at', { type: DataTypes.DATE, allowNull: true });

    await qi.createTable('opportunities', {
      id: id(),
      organization_id: fk('organizations', 'CASCADE'),
      site_id: fk('sites', 'CASCADE'),
      type: { type: DataTypes.ENUM(...OPPORTUNITY_TYPES), allowNull: false },
      /** Aynı fırsatın tekrar hesapta tanınması: tür + sayfa ya da sorgu */
      key_hash: { type: DataTypes.CHAR(16), allowNull: false },
      page: { type: DataTypes.STRING(2048), allowNull: true },
      query: { type: DataTypes.STRING(500), allowNull: true },
      /** Kanıt: ilgili sorgular, metrikler, eşikler ("Neden bunu görüyorum?") */
      data: { type: DataTypes.JSON, allowNull: false },
      estimated_clicks: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      effort: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false },
      confidence: { type: DataTypes.DECIMAL(3, 2), allowNull: false },
      score: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
      status: { type: DataTypes.ENUM('open', 'snoozed', 'dismissed', 'done', 'expired'), allowNull: false, defaultValue: 'open' },
      snoozed_until: { type: DataTypes.DATE, allowNull: true },
      dismiss_reason: { type: DataTypes.STRING(40), allowNull: true },
      done_at: { type: DataTypes.DATE, allowNull: true },
      last_seen_at: { type: DataTypes.DATE, allowNull: false },
      ...timestamps(),
    }, tableOptions);
    await qi.addIndex('opportunities', ['site_id', 'type', 'key_hash'], { unique: true, name: 'opportunities_unique' });
    await qi.addIndex('opportunities', ['site_id', 'status', 'score']);
    await qi.addIndex('opportunities', ['organization_id']);

    await qi.createTable('product_events', {
      id: id(),
      organization_id: fk('organizations', 'CASCADE', true),
      user_id: fk('users', 'SET NULL', true),
      name: { type: DataTypes.STRING(60), allowNull: false },
      props: { type: DataTypes.JSON, allowNull: true },
      ...timestamps(),
    }, tableOptions);
    await qi.addIndex('product_events', ['name', 'created_at']);
    await qi.addIndex('product_events', ['organization_id', 'name']);
    await qi.addIndex('product_events', ['user_id', 'created_at']);
  },
  async down({ context: qi }) {
    await qi.dropTable('product_events');
    await qi.dropTable('opportunities');
    await qi.removeColumn('gsc_connections', 'opportunities_at');
    await qi.removeColumn('gsc_connections', 'backfilled_at');
    await qi.dropTable('gsc_sync_runs');
    await qi.dropTable('gsc_page_daily');
  },
};

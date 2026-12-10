import { DataTypes, QueryTypes } from 'sequelize';
import type { Migration } from './types';
import { fk, id, tableOptions, timestamps } from './types';
import { newId } from '../ids';

/**
 * Etki takibi (docs/kitisel-gelistirme-plani.md 1.6): Kitisel'le yapılan her değişiklik bir aksiyon satırı.
 * - `opportunity`: fırsat kartında "Yaptım" (sayfası olan kartlar)
 * - `article`: Kitisel'in yazdığı ve sitede yayına giren yazı (taslak değil)
 * - `refresh`: uygulanan güncelleme önerisi
 * Kaynağı geri alınırsa (kart yeniden açıldı, güncelleme geri alındı) satır silinir.
 * Mevcut veriden geriye dönük doldurulur.
 */
export const migration: Migration = {
  name: '2026_11_18_0022_impact_actions',
  async up({ context: qi }) {
    await qi.createTable(
      'impact_actions',
      {
        id: id(),
        organization_id: fk('organizations', 'CASCADE'),
        site_id: fk('sites', 'CASCADE'),
        kind: { type: DataTypes.ENUM('opportunity', 'article', 'refresh'), allowNull: false },
        source_id: { type: DataTypes.CHAR(36), allowNull: false },
        opportunity_type: { type: DataTypes.STRING(30), allowNull: true },
        title: { type: DataTypes.STRING(500), allowNull: false },
        page: { type: DataTypes.STRING(2048), allowNull: false },
        done_at: { type: DataTypes.DATE, allowNull: false },
        ...timestamps(),
      },
      tableOptions,
    );
    await qi.addIndex('impact_actions', ['site_id', 'kind', 'source_id'], { unique: true, name: 'impact_actions_source' });
    await qi.addIndex('impact_actions', ['organization_id', 'site_id', 'done_at']);

    const sequelize = qi.sequelize;
    type Row = { organization_id: string; site_id: string; source_id: string; opportunity_type: string | null; title: string; page: string; done_at: Date };
    const select = (sql: string) => sequelize.query<Row>(sql, { type: QueryTypes.SELECT });
    const rows: (Row & { kind: string })[] = [
      ...(
        await select(`SELECT organization_id, site_id, id AS source_id, type AS opportunity_type, COALESCE(query, page) AS title, page, done_at
          FROM opportunities WHERE status = 'done' AND page IS NOT NULL AND done_at IS NOT NULL`)
      ).map((r) => ({ ...r, kind: 'opportunity' })),
      ...(
        await select(`SELECT ci.organization_id, ci.site_id, ci.id AS source_id, NULL AS opportunity_type, ci.title, p.remote_url AS page, p.published_at AS done_at
          FROM content_items ci JOIN articles a ON a.content_item_id = ci.id JOIN publications p ON p.article_id = a.id
          WHERE ci.status = 'published' AND ci.published_as = 'publish' AND p.status = 'published' AND p.remote_url IS NOT NULL AND p.published_at IS NOT NULL`)
      ).map((r) => ({ ...r, kind: 'article' })),
      ...(
        await select(`SELECT r.organization_id, r.site_id, r.id AS source_id, NULL AS opportunity_type, COALESCE(e.title, e.url) AS title, e.url AS page, r.applied_at AS done_at
          FROM content_refreshes r JOIN existing_pages e ON e.id = r.existing_page_id
          WHERE r.status = 'applied' AND r.applied_at IS NOT NULL`)
      ).map((r) => ({ ...r, kind: 'refresh' })),
    ];
    const seen = new Set<string>();
    const now = new Date();
    const values = rows
      .filter((r) => {
        const key = `${r.site_id}:${r.kind}:${r.source_id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((r) => ({ id: newId(), ...r, title: String(r.title ?? '').slice(0, 500), created_at: now, updated_at: now }));
    if (values.length) await qi.bulkInsert('impact_actions', values);
  },
  async down({ context: qi }) {
    await qi.dropTable('impact_actions');
  },
};

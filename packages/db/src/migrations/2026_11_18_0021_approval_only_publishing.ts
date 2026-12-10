import { DataTypes } from 'sequelize';
import type { Migration } from './types';

/**
 * Onaysız yayın yok (docs/kitisel-gelistirme-plani.md 1.7, "Neyi yapmıyoruz"):
 * - `sites.publish_mode` (onay / otomatik) kaldırılır: her yazı incelemeye düşer.
 * - `content_items.approved_at`: kullanıcının onay anı. Yayın işi onaysız yazıyı CMS'e göndermez.
 *   Otomatik modda kendiliğinden planlanmış (onay kaydı olmayan) yazılar incelemeye geri döner.
 * - `sites.cms_status`: onaylanan yazı CMS'te taslak mı açılsın, planlanan tarihte mi yayınlansın.
 *   Yeni sitelerde taslak (plan); mevcut siteler bugünkü davranışla (yayınla) devam eder.
 * - `content_items.published_as`: CMS'e taslak mı yayında mı gönderildi (panelde "Sitede taslak").
 */
export const migration: Migration = {
  name: '2026_11_18_0021_approval_only_publishing',
  async up({ context: qi }) {
    await qi.addColumn('content_items', 'approved_at', { type: DataTypes.DATE, allowNull: true });
    await qi.addColumn('content_items', 'published_as', { type: DataTypes.ENUM('publish', 'draft'), allowNull: true });
    await qi.addColumn('sites', 'cms_status', { type: DataTypes.ENUM('draft', 'publish'), allowNull: false, defaultValue: 'draft' });

    const sequelize = qi.sequelize;
    // Onay kaydı olan yazılar: denetim kaydındaki son onay anı
    await sequelize.query(`
      UPDATE content_items ci
      JOIN (SELECT target_id, MAX(created_at) AS at FROM audit_logs WHERE action = 'content.approved' GROUP BY target_id) a ON a.target_id = ci.id
      SET ci.approved_at = a.at
      WHERE ci.status IN ('scheduled', 'approved', 'published', 'failed')`);
    // Geçmişte yayınlanmış yazılar (otomatik dahil) olduğu gibi kalır
    await sequelize.query(`UPDATE content_items SET approved_at = updated_at WHERE status = 'published' AND approved_at IS NULL`);
    await sequelize.query(`
      UPDATE content_items ci JOIN articles a ON a.content_item_id = ci.id JOIN publications p ON p.article_id = a.id
      SET ci.published_as = 'publish'
      WHERE ci.status = 'published' AND p.status = 'published'`);
    await sequelize.query(`UPDATE content_items ci JOIN site_credentials c ON c.site_id = ci.site_id SET ci.published_as = 'draft' WHERE ci.status = 'published' AND c.kind = 'kitisel'`);
    // Otomatik modda kendiliğinden planlananlar onaya döner
    await sequelize.query(`UPDATE content_items SET status = 'review' WHERE status IN ('scheduled', 'approved') AND approved_at IS NULL`);

    await sequelize.query(`UPDATE sites SET cms_status = 'publish'`);
    await qi.removeColumn('sites', 'publish_mode');
  },
  async down({ context: qi }) {
    await qi.addColumn('sites', 'publish_mode', { type: DataTypes.ENUM('approval', 'auto'), allowNull: false, defaultValue: 'approval' });
    await qi.removeColumn('sites', 'cms_status');
    await qi.removeColumn('content_items', 'published_as');
    await qi.removeColumn('content_items', 'approved_at');
  },
};

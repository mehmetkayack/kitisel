import { DataTypes } from 'sequelize';
import type { Migration } from './types';
import { fk, id, tableOptions, timestamps } from './types';

/**
 * Kartla abonelik (PayTR Direkt API + Kart Saklama + tekrarlayan ödeme):
 * - `billing_cards`: organizasyonun kayıtlı kartı (PayTR `utoken` + `ctoken` şifreli; ekranda marka + son 4 hane).
 * - `organizations`: otomatik yenileme, dönem tipi, başarısız çekimde 7 günlük ek süre ve yeniden deneme planı.
 * - `billing_orders`: siparişin türü (`checkout` / `renewal`), kart saklama isteği ve kart saklanan ödemenin IP'si.
 */
export const migration: Migration = {
  name: '2026_12_10_0023_card_subscriptions',
  async up({ context: qi }) {
    await qi.createTable(
      'billing_cards',
      {
        id: id(),
        organization_id: fk('organizations', 'CASCADE'),
        ciphertext: { type: DataTypes.BLOB, allowNull: false },
        iv: { type: DataTypes.BLOB('tiny'), allowNull: false },
        auth_tag: { type: DataTypes.BLOB('tiny'), allowNull: false },
        key_version: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false },
        last4: { type: DataTypes.CHAR(4), allowNull: false },
        schema: { type: DataTypes.STRING(20), allowNull: true },
        bank: { type: DataTypes.STRING(80), allowNull: true },
        brand: { type: DataTypes.STRING(40), allowNull: true },
        expiry_month: { type: DataTypes.STRING(2), allowNull: true },
        expiry_year: { type: DataTypes.STRING(4), allowNull: true },
        /** Kartın saklandığı ödemedeki müşteri IP'si (tekrarlayan ödemede PayTR `user_ip` ister) */
        user_ip: { type: DataTypes.STRING(45), allowNull: false },
        ...timestamps(),
      },
      tableOptions,
    );
    await qi.addIndex('billing_cards', ['organization_id'], { unique: true, name: 'billing_cards_org' });

    await qi.addColumn('organizations', 'auto_renew', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
    await qi.addColumn('organizations', 'billing_interval', { type: DataTypes.ENUM('monthly', 'yearly'), allowNull: true });
    await qi.addColumn('organizations', 'grace_until', { type: DataTypes.DATE, allowNull: true });
    await qi.addColumn('organizations', 'renewal_attempts', { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 });
    await qi.addColumn('organizations', 'next_renewal_attempt_at', { type: DataTypes.DATE, allowNull: true });
    await qi.addColumn('organizations', 'renewal_failure_notified_for', { type: DataTypes.DATE, allowNull: true });
    await qi.addIndex('organizations', ['auto_renew', 'current_period_end'], { name: 'organizations_renewal' });

    await qi.addColumn('billing_orders', 'kind', { type: DataTypes.ENUM('checkout', 'renewal'), allowNull: false, defaultValue: 'checkout' });
    await qi.addColumn('billing_orders', 'store_card', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
    // Kart saklanan ödemede müşterinin IP'si: kart kaydına aktarılır (tekrarlayan ödemede PayTR `user_ip` ister)
    await qi.addColumn('billing_orders', 'client_ip', { type: DataTypes.STRING(45), allowNull: true });
  },
  async down({ context: qi }) {
    await qi.removeColumn('billing_orders', 'client_ip');
    await qi.removeColumn('billing_orders', 'store_card');
    await qi.removeColumn('billing_orders', 'kind');
    await qi.removeIndex('organizations', 'organizations_renewal');
    for (const c of ['renewal_failure_notified_for', 'next_renewal_attempt_at', 'renewal_attempts', 'grace_until', 'billing_interval', 'auto_renew']) {
      await qi.removeColumn('organizations', c);
    }
    await qi.dropTable('billing_cards');
  },
};

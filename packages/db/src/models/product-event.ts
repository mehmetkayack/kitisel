import type { CreationOptional, InferAttributes, InferCreationAttributes, Sequelize } from 'sequelize';
import { DataTypes, Model } from 'sequelize';
import { idColumn } from '../ids';

/**
 * Ürün analitiği olayı (aktivasyon, geri dönüş, dönüşüm). Sadece eklenir; okumalar tüm kiracıları kapsayan
 * admin özetleridir. Olaylarda kişisel veri ya da içerik metni tutulmaz, sadece tür ve sayılar.
 */
export class ProductEvent extends Model<InferAttributes<ProductEvent>, InferCreationAttributes<ProductEvent>> {
  declare id: CreationOptional<string>;
  declare organizationId: string | null;
  declare userId: string | null;
  declare name: string;
  declare props: Record<string, string | number | boolean | null> | null;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): void {
    ProductEvent.init(
      {
        id: idColumn,
        organizationId: { type: DataTypes.CHAR(36), allowNull: true },
        userId: { type: DataTypes.CHAR(36), allowNull: true },
        name: { type: DataTypes.STRING(60), allowNull: false },
        props: { type: DataTypes.JSON, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      { sequelize, tableName: 'product_events', underscored: true },
    );
  }
}

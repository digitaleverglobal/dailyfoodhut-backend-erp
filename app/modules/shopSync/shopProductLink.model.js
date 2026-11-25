// Which ERP product a Khilgaon Mart product is, so a rename in the shop
// renames the ERP product instead of creating a second one.
module.exports = (sequelize, DataTypes) => {
  const ShopProductLink = sequelize.define(
    "ShopProductLink",
    {
      Id: {
        type: DataTypes.INTEGER(10),
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },
      shopProductId: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        unique: "shop_product_links_shop_product_id",
      },
      erpProductId: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
    },
    {
      timestamps: true,
      tableName: "ShopProductLinks",
    },
  );

  return ShopProductLink;
};

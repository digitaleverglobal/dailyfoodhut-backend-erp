// Saved product list for the Daily Profit & Loss screen: one row per mode,
// loaded into the table each day so only units sold need entering.
module.exports = (sequelize, DataTypes) => {
  const ProfitLossTemplate = sequelize.define("ProfitLossTemplate", {
    Id: {
      type: DataTypes.INTEGER(10),
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },
    mode: {
      type: DataTypes.STRING(16),
      allowNull: false,
      unique: true,
      defaultValue: "product",
    },
    // JSON array of Stock Product (inventory overview) ids, in display order.
    productIds: {
      type: DataTypes.TEXT,
      allowNull: false,
      defaultValue: "[]",
    },
    // JSON array of the addresses the daily invoice email goes to.
    invoiceEmails: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  });

  return ProfitLossTemplate;
};

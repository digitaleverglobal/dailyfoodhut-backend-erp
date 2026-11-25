// DM Expense platforms (Facebook, Google, ...). Ad accounts store the name in
// MarketingBooks.platform and their entries in MarketingExpenses.category.
module.exports = (sequelize, DataTypes) => {
  const MarketingPlatform = sequelize.define(
    "MarketingPlatform",
    {
      Id: {
        type: DataTypes.INTEGER(10),
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },
      name: {
        type: DataTypes.STRING(32),
        allowNull: false,
        validate: { notEmpty: true },
      },
      deletedAt: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      timestamps: true,
      paranoid: true,
    },
  );

  return MarketingPlatform;
};

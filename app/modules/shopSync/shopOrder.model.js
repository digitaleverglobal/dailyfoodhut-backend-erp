// A Khilgaon Mart order pushed into the ERP. One row per order and event:
// "intransit" (Courier Pickup / Sales) moves stock out through Intransit
// Product, "return" (Returned) brings it back through Sales Return.
module.exports = (sequelize, DataTypes) => {
  const ShopOrder = sequelize.define(
    "ShopOrder",
    {
      Id: {
        type: DataTypes.INTEGER(10),
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },
      shopOrderId: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      event: {
        type: DataTypes.STRING(16),
        allowNull: false,
      },
      invoice: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      customerName: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      customerPhone: {
        type: DataTypes.STRING(32),
        allowNull: true,
      },
      customerAddress: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      courier: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      orderSource: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      shopStatus: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      subtotal: {
        type: DataTypes.DECIMAL(14, 2),
        defaultValue: 0,
      },
      deliveryCharge: {
        type: DataTypes.DECIMAL(14, 2),
        defaultValue: 0,
      },
      discount: {
        type: DataTypes.DECIMAL(14, 2),
        defaultValue: 0,
      },
      total: {
        type: DataTypes.DECIMAL(14, 2),
        defaultValue: 0,
      },
      paid: {
        type: DataTypes.DECIMAL(14, 2),
        defaultValue: 0,
      },
      orderDate: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      // Shop order lines: { name, variant, variantValue, qty, price, image }.
      items: {
        type: DataTypes.JSON,
        defaultValue: [],
      },
      // ERP stock lines used for the movement, so a return puts back exactly
      // what the intransit took out: { inventoryId, name, quantity, variants }.
      stockItems: {
        type: DataTypes.JSON,
        defaultValue: [],
      },
      // synced | no_stock | skipped | failed
      syncStatus: {
        type: DataTypes.STRING(16),
        allowNull: false,
        defaultValue: "failed",
      },
      syncMessage: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      syncedAt: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      attempts: {
        type: DataTypes.INTEGER(10),
        defaultValue: 0,
      },
      batchId: {
        type: DataTypes.STRING,
        allowNull: true,
      },
    },
    {
      timestamps: true,
      tableName: "ShopOrders",
      // Named explicitly: sync() compares by name, and an unnamed index is
      // re-added (and fails) on every start.
      indexes: [
        {
          name: "shop_orders_shop_order_id_event",
          unique: true,
          fields: ["shopOrderId", "event"],
        },
      ],
    },
  );

  return ShopOrder;
};

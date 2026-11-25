const { DataTypes } = require("sequelize");
const db = require("../db/db");

const InventoryMaster = require("../app/modules/inventoryMaster/inventoryMaster.model")(
  db.sequelize,
  DataTypes,
);
const IntransitProduct = require("../app/modules/inTransitProduct/inTransitProduct.model")(
  db.sequelize,
  DataTypes,
);

const shouldApply = process.argv.includes("--apply");

const toNumber = (value) => {
  const number = Number(value || 0);
  return Number.isFinite(number) ? number : 0;
};

const parseItems = (value) => {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "string") return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const findInventory = async (id, cache) => {
  const inventoryId = Number(id || 0);
  if (!inventoryId) return null;
  if (cache.has(inventoryId)) return cache.get(inventoryId);

  const inventory = await InventoryMaster.findOne({
    where: { Id: inventoryId },
    attributes: ["Id", "name", "purchase_price"],
    raw: true,
  });

  cache.set(inventoryId, inventory || null);
  return inventory || null;
};

const calculateTotalPurchasePrice = async (row, cache) => {
  const items = parseItems(row.items);

  if (items.length) {
    let total = 0;
    const missing = [];

    for (const item of items) {
      const inventoryId = item.productId || item.receivedId;
      const inventory = await findInventory(inventoryId, cache);

      if (!inventory) {
        missing.push(inventoryId);
        continue;
      }

      total += toNumber(item.quantity) * toNumber(inventory.purchase_price);
    }

    return { total, missing };
  }

  const inventory = await findInventory(row.productId, cache);
  if (!inventory) return { total: 0, missing: [row.productId] };

  return {
    total: toNumber(row.quantity) * toNumber(inventory.purchase_price),
    missing: [],
  };
};

const main = async () => {
  await db.sequelize.authenticate();

  const rows = await IntransitProduct.findAll({
    attributes: ["Id", "productId", "quantity", "purchase_price", "items"],
    paranoid: true,
    order: [["Id", "ASC"]],
    raw: true,
  });

  const inventoryCache = new Map();
  const updates = [];
  const missingRows = [];

  for (const row of rows) {
    const { total, missing } = await calculateTotalPurchasePrice(
      row,
      inventoryCache,
    );
    const currentPurchasePrice = toNumber(row.purchase_price);

    if (missing.length) {
      missingRows.push({ id: row.Id, missing });
    }

    if (currentPurchasePrice !== total) {
      updates.push({
        id: row.Id,
        oldPurchasePrice: currentPurchasePrice,
        newPurchasePrice: total,
      });
    }
  }

  console.log(
    `${shouldApply ? "Apply" : "Dry run"}: ${updates.length} of ${rows.length} in-transit rows need purchase_price update.`,
  );

  if (missingRows.length) {
    console.log(
      `Skipped/missing inventory references found in ${missingRows.length} rows:`,
    );
    console.table(missingRows.slice(0, 20));
  }

  if (updates.length) {
    console.table(updates.slice(0, 20));
  }

  if (!shouldApply) {
    console.log("No data changed. Run with --apply to update the database.");
    return;
  }

  await db.sequelize.transaction(async (transaction) => {
    for (const update of updates) {
      await IntransitProduct.update(
        { purchase_price: update.newPurchasePrice },
        { where: { Id: update.id }, transaction },
      );
    }
  });

  console.log(
    `Updated ${updates.length} IntransitProducts.purchase_price values.`,
  );
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.sequelize.close();
  });

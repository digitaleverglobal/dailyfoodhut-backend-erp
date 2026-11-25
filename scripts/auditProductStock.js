require("dotenv").config();

const db = require("../models");
const parseVariants = require("../shared/parseVariants");
const { getInventoryDisplayQuantity } = require("../shared/variantQuantity");

const n = (value) => {
  const numeric = Number(value || 0);
  return Number.isFinite(numeric) ? numeric : 0;
};

const variantKey = (variant = {}) =>
  `${String(variant.size || "").trim()}__${String(variant.color || "").trim()}`;

const variantLabel = (key) => {
  const [size, color] = String(key).split("__");
  return [size || "N/A", color || "N/A"].join("/");
};

const parseItems = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const getMovementVariants = (row = {}) => parseVariants(row.variants);

const getMovementQuantity = (row = {}) => {
  const variants = getMovementVariants(row);
  if (variants.length) {
    return variants.reduce((sum, variant) => sum + n(variant.quantity), 0);
  }

  return n(row.quantity);
};

const addExpected = (expectedByInventoryId, inventoryId, delta, variants, source) => {
  if (!inventoryId || !delta) return;

  const key = Number(inventoryId);
  const entry =
    expectedByInventoryId.get(key) ||
    {
      quantity: 0,
      variants: new Map(),
      sources: new Map(),
    };

  entry.quantity += delta;
  entry.sources.set(source, n(entry.sources.get(source)) + delta);

  const parsedVariants = parseVariants(variants);
  for (const variant of parsedVariants) {
    const vKey = variantKey(variant);
    const qty = n(variant.quantity);
    entry.variants.set(vKey, n(entry.variants.get(vKey)) + Math.sign(delta) * qty);
  }

  expectedByInventoryId.set(key, entry);
};

const getPlainRows = async (model) =>
  model.findAll({
    raw: true,
    paranoid: true,
    order: [["Id", "ASC"]],
  });

const getCurrentVariantMap = (row = {}) => {
  const map = new Map();
  for (const variant of parseVariants(row.variants)) {
    map.set(variantKey(variant), n(variant.quantity));
  }
  return map;
};

const compareVariantMaps = (expected = new Map(), actual = new Map()) => {
  const keys = new Set([...expected.keys(), ...actual.keys()]);
  const mismatches = [];

  for (const key of keys) {
    const expectedQty = n(expected.get(key));
    const actualQty = n(actual.get(key));
    const diff = actualQty - expectedQty;

    if (diff !== 0) {
      mismatches.push({
        variant: variantLabel(key),
        expected: expectedQty,
        actual: actualQty,
        diff,
      });
    }
  }

  return mismatches;
};

const main = async () => {
  const [
    inventoryRows,
    receivedRows,
    inTransitRows,
    salesReturnRows,
    damageRows,
    damageRepairedRows,
    purchaseReturnRows,
    posRows,
    damageRepairingStockRows,
  ] = await Promise.all([
    getPlainRows(db.inventoryMaster),
    getPlainRows(db.receivedProduct),
    getPlainRows(db.inTransitProduct),
    getPlainRows(db.returnProduct),
    getPlainRows(db.damageProduct),
    getPlainRows(db.damageRepaired),
    getPlainRows(db.purchaseReturnProduct),
    getPlainRows(db.posReport),
    getPlainRows(db.damageReparingStock),
  ]);

  const inventoryById = new Map(inventoryRows.map((row) => [Number(row.Id), row]));
  const inventoryIdsByCatalogProductId = new Map();
  const damageRepairingStockById = new Map(
    damageRepairingStockRows.map((row) => [Number(row.Id), row]),
  );

  for (const row of inventoryRows) {
    const catalogProductId = Number(row.productId);
    if (!catalogProductId) continue;
    const list = inventoryIdsByCatalogProductId.get(catalogProductId) || [];
    list.push(Number(row.Id));
    inventoryIdsByCatalogProductId.set(catalogProductId, list);
  }

  const resolveInventoryIdFromCatalogProductId = (catalogProductId) => {
    const ids = inventoryIdsByCatalogProductId.get(Number(catalogProductId)) || [];
    return ids.length === 1 ? ids[0] : null;
  };

  const expectedByInventoryId = new Map();
  const unresolved = [];

  for (const row of receivedRows) {
    const inventoryId = resolveInventoryIdFromCatalogProductId(row.productId);
    if (!inventoryId) {
      unresolved.push({
        source: "receivedProduct",
        id: row.Id,
        productId: row.productId,
        reason: "catalog productId did not map to exactly one inventory row",
      });
      continue;
    }
    addExpected(
      expectedByInventoryId,
      inventoryId,
      getMovementQuantity(row),
      getMovementVariants(row),
      "purchaseProduct",
    );
  }

  for (const row of salesReturnRows) {
    addExpected(
      expectedByInventoryId,
      row.productId,
      getMovementQuantity(row),
      getMovementVariants(row),
      "salesReturn",
    );
  }

  for (const row of damageRepairedRows) {
    const repairingStock = damageRepairingStockById.get(Number(row.productId));
    const inventoryId = repairingStock
      ? resolveInventoryIdFromCatalogProductId(repairingStock.productId)
      : null;

    if (!inventoryId) {
      unresolved.push({
        source: "damageRepaired",
        id: row.Id,
        productId: row.productId,
        reason: "damage repairing stock did not map to an inventory row",
      });
      continue;
    }

    addExpected(
      expectedByInventoryId,
      inventoryId,
      getMovementQuantity(row),
      getMovementVariants(row),
      "damageRepaired",
    );
  }

  for (const row of inTransitRows) {
    addExpected(
      expectedByInventoryId,
      row.productId,
      -getMovementQuantity(row),
      getMovementVariants(row),
      "inTransitProduct",
    );
  }

  for (const row of damageRows) {
    addExpected(
      expectedByInventoryId,
      row.productId,
      -getMovementQuantity(row),
      getMovementVariants(row),
      "damageProduct",
    );
  }

  for (const row of purchaseReturnRows) {
    addExpected(
      expectedByInventoryId,
      row.productId,
      -getMovementQuantity(row),
      getMovementVariants(row),
      "purchaseReturn",
    );
  }

  for (const row of posRows) {
    for (const item of parseItems(row.items)) {
      const inventoryId = Number(item.Id || item.productId || item.receivedId);
      const qty = n(item.qty || item.quantity);
      if (!inventoryId || qty <= 0) continue;
      addExpected(
        expectedByInventoryId,
        inventoryId,
        -qty,
        parseVariants(item.variants),
        "pos",
      );
    }
  }

  const mismatches = [];
  let expectedTotal = 0;
  let actualTotal = 0;

  for (const inventory of inventoryRows) {
    const inventoryId = Number(inventory.Id);
    const expected = expectedByInventoryId.get(inventoryId) || {
      quantity: 0,
      variants: new Map(),
      sources: new Map(),
    };
    const actualQty = getInventoryDisplayQuantity(inventory);
    const expectedQty = expected.quantity;
    const quantityDiff = actualQty - expectedQty;
    expectedTotal += expectedQty;
    actualTotal += actualQty;

    const actualVariants = getCurrentVariantMap(inventory);
    const variantMismatches = compareVariantMaps(expected.variants, actualVariants);

    if (quantityDiff || variantMismatches.length) {
      mismatches.push({
        inventoryId,
        productId: inventory.productId,
        name: inventory.name,
        expected: expectedQty,
        actual: actualQty,
        diff: quantityDiff,
        sourceBreakdown: Object.fromEntries(expected.sources.entries()),
        variantMismatches,
      });
    }
  }

  const sourceTotals = {};
  for (const entry of expectedByInventoryId.values()) {
    for (const [source, qty] of entry.sources.entries()) {
      sourceTotals[source] = n(sourceTotals[source]) + qty;
    }
  }

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        counts: {
          inventoryProducts: inventoryRows.length,
          purchaseProducts: receivedRows.length,
          inTransitProducts: inTransitRows.length,
          salesReturns: salesReturnRows.length,
          damageProducts: damageRows.length,
          damageRepaired: damageRepairedRows.length,
          purchaseReturns: purchaseReturnRows.length,
          posReports: posRows.length,
        },
        sourceTotals,
        totals: {
          expected: expectedTotal,
          actual: actualTotal,
          diff: actualTotal - expectedTotal,
        },
        mismatchCount: mismatches.length,
        unresolvedCount: unresolved.length,
        mismatches,
        unresolved,
      },
      null,
      2,
    ),
  );
};

main()
  .then(async () => {
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    process.exit(1);
  });

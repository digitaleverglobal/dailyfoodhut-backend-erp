// Go-live for weighted-average costing (run ONCE, right after deploying the
// backend that contains shared/averageCostEngine.js):
//
//   node scripts/goLiveAverageCost.js           # dry run, no writes
//   node scripts/goLiveAverageCost.js --apply   # write the seed rows
//
// For every live stock row of all 7 pools it writes one AVERAGE_SEED
// StockMovement (quantity 0) carrying today's price as the starting average,
// and stores that average on Stock Product / Damage / Repairing rows. From
// then on the average cost engine re-costs every movement logged after the
// seed; every date before go-live is valued at this seeded average.
require("dotenv").config();
const { Sequelize } = require("sequelize");
// Don't let loading the models run sync()/ensure* against the database.
Sequelize.prototype.sync = () => new Promise(() => {});
const db = require("../models");
const { POOLS, businessDate, liveBalances } = require("../shared/stockReportBalances");
const { currentAverage, averageFields } = require("../shared/averageCost");
const { findStockRow } = require("../shared/averageCostEngine");

const apply = process.argv.includes("--apply");

(async () => {
  const existing = await db.stockMovement.count({ where: { operation: "AVERAGE_SEED" } });
  if (existing) {
    console.log(`Already live: ${existing} AVERAGE_SEED rows exist. Nothing to do.`);
    process.exit(0);
  }
  const today = businessDate();
  await db.sequelize.transaction(async (transaction) => {
    const stocksByType = {};
    for (const [type, pool] of Object.entries(POOLS)) {
      stocksByType[type] = db[pool.model]
        ? await db[pool.model].findAll({ raw: true, paranoid: false, transaction })
        : [];
    }
    const now = new Date();
    const rows = [];
    const stockUpdates = [];
    for (const [key, live] of liveBalances(stocksByType)) {
      const type = key.split(":")[0];
      const stock = findStockRow(stocksByType, key);
      if (!stock) continue;
      // Damage / Repairing start at the product's Stock Product price (what the
      // reports and Damage Total Balance already use); their own running
      // purchase_price totals are stale.
      const productRow = (type === "DamageStock" || type === "RepairingStock")
        ? findStockRow(stocksByType, `ProductStock:product:${stock.productId}`)
        : null;
      const average = Math.round(
        (productRow ? currentAverage("ProductStock", productRow) : currentAverage(type, stock)) * 10000,
      ) / 10000;
      rows.push({
        sourceType: "AverageCostGoLive", sourceId: null, operation: "AVERAGE_SEED",
        stockType: type, stockRowId: stock.Id, productId: stock.productId || null,
        itemId: POOLS[type].id === "packagingItemId" ? stock.packagingItemId : stock.itemId || null,
        manufacturerId: stock.manufacturerId || null, variantKey: stock.variantKey || null,
        name: stock.name || live.name, direction: "NONE", unit: POOLS[type].id === "productId" ? "Pcs" : stock.unit,
        date: today, quantityChange: 0, balanceBefore: live.quantity, balanceAfter: live.quantity,
        averageCostAfter: average, createdAt: now, updatedAt: now,
      });
      if (POOLS[type].id === "productId") {
        stockUpdates.push({ model: db[POOLS[type].model], id: stock.Id, fields: averageFields(type, { average, quantityAfter: live.quantity }) });
      }
    }
    const byType = rows.reduce((acc, row) => ({ ...acc, [row.stockType]: (acc[row.stockType] || 0) + 1 }), {});
    console.log(`go-live date ${today}: ${rows.length} seed rows`, byType);
    console.table(rows.filter((row) => row.stockType === "ProductStock").slice(0, 10)
      .map((row) => ({ name: row.name, qty: row.balanceAfter, startingAverage: row.averageCostAfter })));
    if (!apply) {
      console.log("DRY RUN — nothing written. Re-run with --apply to go live.");
      return;
    }
    // Always one go-live marker (not a stock pool, quantity 0), so a brand-new
    // website with no stock yet still goes live — the engine keys off the
    // highest AVERAGE_SEED Id.
    rows.push({
      sourceType: "AverageCostGoLive", sourceId: null, operation: "AVERAGE_SEED",
      stockType: "AverageCostGoLive", name: "Weighted-average costing go-live",
      direction: "NONE", date: today, quantityChange: 0, balanceBefore: 0, balanceAfter: 0,
      createdAt: now, updatedAt: now,
    });
    await db.stockMovement.bulkCreate(rows, { transaction });
    for (const update of stockUpdates) {
      await update.model.update({ averageCost: update.fields.averageCost }, { where: { Id: update.id }, transaction });
    }
    console.log("Weighted-average costing is live.");
  });
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

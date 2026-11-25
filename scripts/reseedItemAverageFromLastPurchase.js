// Re-seed Item Stock's starting weighted average from the last Item Purchase
// before go-live (holygift's go-live seed took Item Stock `cost`, which FIFO
// had filled from phantom layers — see memory/holygift-average-seed-audit).
//
//   node scripts/reseedItemAverageFromLastPurchase.js           # dry run
//   node scripts/reseedItemAverageFromLastPurchase.js --apply   # write
//
// Only the AVERAGE_SEED rows of the ItemStock pool change (averageCostAfter);
// the average cost engine then re-costs everything logged after go-live in
// the open month from that starting price. Purchases whose unit can't belong
// to the stock row (Pcs into a Gram/Ml row) are skipped as price sources.
// Items with no usable purchase keep their current seed.
require("dotenv").config();
const { Sequelize, Op } = require("sequelize");
// Don't let loading the models run sync()/ensure* against the database.
Sequelize.prototype.sync = () => new Promise(() => {});
const db = require("../models");
const { toBaseStockPayload } = require("../helpers/unitConversionHelper");
const { recomputeAverageCosts } = require("../shared/averageCostRunner");

const apply = process.argv.includes("--apply");
const round4 = (value) => Math.round(Number(value || 0) * 10000) / 10000;
const dateKey = (value) => String(value instanceof Date ? value.toISOString() : value).slice(0, 10);

(async () => {
  const seeds = await db.stockMovement.findAll({
    where: { operation: "AVERAGE_SEED", stockType: "ItemStock" },
    raw: true,
  });
  if (!seeds.length) {
    console.log("No ItemStock AVERAGE_SEED rows — average costing isn't live here.");
    process.exit(0);
  }
  const stockRows = await db.itemMaster.findAll({
    where: { Id: { [Op.in]: seeds.map((s) => s.stockRowId) } },
    raw: true,
    paranoid: false,
  });
  const stockById = new Map(stockRows.map((row) => [row.Id, row]));
  const purchases = await db.manufacture.findAll({
    attributes: ["Id", "itemId", "unit", "unitValue", "cost", "date", "createdAt"],
    order: [["date", "DESC"], ["Id", "DESC"]],
    raw: true,
  });

  const changes = [];
  for (const seed of seeds) {
    const stock = stockById.get(seed.stockRowId);
    if (!stock) continue;
    const stockUnit = toBaseStockPayload(stock.unit, 1);
    // Only purchases entered before go-live: later ones are already costed by
    // the engine as inflows after the seed.
    const last = purchases.find((p) => {
      if (Number(p.itemId) !== Number(stock.itemId)) return false;
      if (new Date(p.createdAt) > new Date(seed.createdAt)) return false;
      const base = toBaseStockPayload(p.unit || "Pcs", p.unitValue);
      // Weight/volume rows only take weight/volume purchases (not "Pcs").
      if (stockUnit.isConvertedUnit && base.unit !== stockUnit.unit) return false;
      return base.unitValue > 0 && Number(p.cost) > 0;
    });
    if (!last) continue;
    const base = toBaseStockPayload(last.unit || "Pcs", last.unitValue);
    const price = round4(Number(last.cost) / base.unitValue);
    if (Math.abs(price - Number(seed.averageCostAfter || 0)) < 0.0001) continue;
    changes.push({
      seedId: seed.Id,
      item: stock.name,
      qtyAtGoLive: Number(seed.balanceAfter),
      unit: stock.unit,
      oldAverage: Number(seed.averageCostAfter || 0),
      newAverage: price,
      fromPurchase: `#${last.Id} ${dateKey(last.date)} ${last.unitValue} ${last.unit} ৳${last.cost}`,
      valueChange: Math.round((price - Number(seed.averageCostAfter || 0)) * Number(seed.balanceAfter)),
    });
  }

  changes.sort((a, b) => Math.abs(b.valueChange) - Math.abs(a.valueChange));
  console.table(changes);
  const total = changes.reduce((sum, c) => sum + c.valueChange, 0);
  console.log(`${changes.length} of ${seeds.length} Item Stock seeds change; go-live stock value change ৳${total}`);
  if (!apply) {
    console.log("DRY RUN — nothing written. Re-run with --apply to write.");
    process.exit(0);
  }

  await db.sequelize.transaction(async (transaction) => {
    for (const change of changes) {
      await db.stockMovement.update(
        { averageCostAfter: change.newAverage },
        { where: { Id: change.seedId }, transaction },
      );
    }
  });
  console.log("Seeds updated. Re-costing the open month…");
  console.log(await recomputeAverageCosts());
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

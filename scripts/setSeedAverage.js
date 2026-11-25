// Set the go-live starting average of specific stock rows by hand — for rows
// that went live at ৳0 because their source documents carried no price (a
// price is never 0: see memory/weighted-average-costing).
//
//   node scripts/setSeedAverage.js ItemStock 26=25.62 27=22.77           # dry run
//   node scripts/setSeedAverage.js ItemStock 26=25.62 27=22.77 --apply   # write
//
// Each "<stockRowId>=<unit price per base unit>" updates that row's
// AVERAGE_SEED averageCostAfter; the average cost engine then re-costs the
// open month from it (the row's cost becomes average × quantity).
require("dotenv").config();
const { Sequelize } = require("sequelize");
// Don't let loading the models run sync()/ensure* against the database.
Sequelize.prototype.sync = () => new Promise(() => {});
const db = require("../models");
const { recomputeAverageCosts } = require("../shared/averageCostRunner");

const [stockType, ...rest] = process.argv.slice(2);
const apply = rest.includes("--apply");
const prices = rest
  .filter((arg) => arg.includes("="))
  .map((arg) => {
    const [rowId, price] = arg.split("=");
    return { rowId: Number(rowId), price: Number(price) };
  });

(async () => {
  if (!stockType || !prices.length || prices.some((p) => !(p.rowId > 0) || !(p.price > 0))) {
    throw new Error("Usage: node scripts/setSeedAverage.js <StockType> <rowId>=<price> ... [--apply]");
  }
  const changes = [];
  for (const { rowId, price } of prices) {
    const seed = await db.stockMovement.findOne({
      where: { operation: "AVERAGE_SEED", stockType, stockRowId: rowId },
      order: [["Id", "DESC"]],
      raw: true,
    });
    if (!seed) throw new Error(`No ${stockType} go-live seed for stock row ${rowId}`);
    changes.push({
      seedId: seed.Id,
      stockRowId: rowId,
      name: seed.name,
      qtyAtGoLive: Number(seed.balanceAfter),
      oldAverage: Number(seed.averageCostAfter || 0),
      newAverage: price,
    });
  }
  console.table(changes);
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
  console.error(error.message);
  process.exit(1);
});

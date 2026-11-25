// Backfill `fifo_cost` on historical in_transit_product / return_product rows
// (Phase 3). New rows get their real FIFO cost from the cost layers; this fills
// the past so the reports read one consistent cost column.
//
//   fifo_cost = purchase_price   (the value frozen on the row at the time —
//                                 kept verbatim, including 0)
//
// No estimation. A 0 means "cost not recorded" — the user sets it later via the
// Stock Product price editor. `--reset` re-copies purchase_price over any value
// already there (use it to undo an earlier estimated backfill).
//
// Dry run:  node scripts/backfillFifoCost.js
// Apply:    node scripts/backfillFifoCost.js --apply
// Reset:    node scripts/backfillFifoCost.js --apply --reset
const { DataTypes } = require("sequelize");
const db = require("../db/db");

const InTransit =
  require("../app/modules/inTransitProduct/inTransitProduct.model")(
    db.sequelize,
    DataTypes,
  );
const Return = require("../app/modules/returnProduct/returnProduct.model")(
  db.sequelize,
  DataTypes,
);

const shouldApply = process.argv.includes("--apply");
const resetAll = process.argv.includes("--reset");

const TABLES = [InTransit.getTableName(), Return.getTableName()];

const scalar = async (sql) => {
  const [rows] = await db.sequelize.query(sql);
  return Number(rows[0].n);
};

const backfillTable = async (table) => {
  const missing = await scalar(
    `SELECT COUNT(*) AS n FROM ${table} WHERE fifo_cost IS NULL`,
  );
  const zero = await scalar(
    `SELECT COUNT(*) AS n FROM ${table} WHERE fifo_cost = 0 OR purchase_price = 0`,
  );
  console.log(
    `${table}: ${missing} missing fifo_cost, ${zero} rows will be 0 (cost not recorded)`,
  );

  if (!shouldApply) return;

  const where = resetAll ? "" : "WHERE fifo_cost IS NULL";
  const [, res] = await db.sequelize.query(
    `UPDATE ${table} SET fifo_cost = purchase_price ${where}`,
  );

  const stillNull = await scalar(
    `SELECT COUNT(*) AS n FROM ${table} WHERE fifo_cost IS NULL`,
  );
  console.log(
    `  applied — ${res?.affectedRows ?? "?"} rows set to purchase_price, still null: ${stillNull}`,
  );
};

const main = async () => {
  await db.sequelize.authenticate();
  for (const table of TABLES) {
    await backfillTable(table);
  }
  if (!shouldApply) {
    console.log("\nDry run — nothing changed. Re-run with --apply.");
  }
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.sequelize.close();
  });

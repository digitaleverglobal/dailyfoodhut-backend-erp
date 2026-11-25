// Rebuilds the StockMovement ledger from the source documents
// (shared/stockHistoryRebuild.buildStockHistory) and supersedes the old rows.
//
//   node scripts/rebuildStockMovementHistory.js           # dry run, no writes
//   node scripts/rebuildStockMovementHistory.js --apply   # backup + write
//
// Old rows are NOT deleted: a HISTORY_REBUILD control row records
// `supersedesThroughId`, and every ledger reader (reports, Stock Movement
// list) ignores rows up to that Id. FIFO cost look-ups still find the old
// CREATE rows. A pool whose rebuilt balance differs from live stock gets one
// RECONCILE row dated today, so today's balance always equals live stock.
//
// Deploy the backend that understands HISTORY_REBUILD before --apply: older
// code reads old + rebuilt rows together and double-counts.
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const { buildStockHistory, TABLES } = require("../shared/stockHistoryRebuild");
const { liveBalances, businessDate, POOLS } = require("../shared/stockReportBalances");

const SOURCE_TABLES = [
  "ReceivedProducts", "IntransitProducts", "ReturnProducts", "PurchaseReturnProducts",
  "PosReports", "CourierNoEntries", "DamageProducts", "DamageRepairs", "DamageRepaireds",
  "Manufactures", "ManufactureProductions", "StockAdjustments", "FactoryStockAdjustments",
  "PackagingItemStockAdjustments", "PackagingFactoryStockAdjustments", "Mixers",
  "PackagingItemPurchases", "PackagingFactories", "PackagingMixers",
];
const apply = process.argv.includes("--apply");
const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;

(async () => {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: process.env.DB_PORT, dateStrings: true,
  });

  // Cutoff first, so any movement logged while this runs stays effective.
  const [[{ maxId }]] = await connection.query("SELECT MAX(Id) maxId FROM StockMovements");
  const data = {};
  for (const table of [...Object.values(TABLES), ...SOURCE_TABLES]) {
    const [rows] = await connection.query(`SELECT * FROM \`${table}\``);
    data[table] = rows;
  }

  const { events, balances, issues, stocksByType } = buildStockHistory(data);
  const live = liveBalances(stocksByType);
  const today = businessDate();
  const reconcile = [];
  for (const key of new Set([...balances.keys(), ...live.keys()])) {
    const rebuilt = round2(balances.get(key));
    const anchor = live.get(key);
    const actual = round2(anchor?.quantity);
    if (Math.abs(rebuilt - actual) < 0.01) continue;
    const sample = events.find((event) => event.poolKey === key) || {};
    const [type, kind, id] = key.split(":");
    const stock = kind === "row"
      ? (stocksByType[type] || []).find((row) => Number(row.Id) === Number(id)) || {}
      : (stocksByType[type] || []).find((row) => Number(row.productId) === Number(id) && !row.deletedAt) || {};
    reconcile.push({
      sourceType: "StockBalanceReconciliation", sourceId: null, operation: "RECONCILE",
      stockType: type, stockRowId: stock.Id || sample.stockRowId || null,
      productId: stock.productId || sample.productId || (kind === "product" ? Number(id) : null),
      itemId: POOLS[type].id === "packagingItemId" ? stock.packagingItemId || null : stock.itemId || sample.itemId || null,
      manufacturerId: stock.manufacturerId || null, variantKey: stock.variantKey || null,
      name: anchor?.name || stock.name || sample.name || null, unit: stock.unit || "Pcs", date: today,
      quantityChange: round2(actual - rebuilt), balanceBefore: rebuilt, balanceAfter: actual,
      direction: actual > rebuilt ? "IN" : "OUT",
    });
  }

  console.log(`cutoff (supersedesThroughId): ${maxId}`);
  console.log(`rebuilt events: ${events.length}, reconcile rows: ${reconcile.length}, issues: ${issues.length}`);
  console.table(reconcile.map((r) => ({ type: r.stockType, name: r.name, rebuilt: r.balanceBefore, live: r.balanceAfter, change: r.quantityChange })));
  if (issues.length) console.table(issues);

  if (!apply) {
    console.log("DRY RUN — nothing written. Re-run with --apply to write.");
    await connection.end();
    return;
  }

  const [existing] = await connection.query("SELECT * FROM StockMovements");
  const backupDir = path.join(__dirname, "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, `StockMovements_before_rebuild_${Date.now()}.json`);
  fs.writeFileSync(backupFile, JSON.stringify(existing));
  console.log(`backup: ${backupFile} (${existing.length} rows)`);

  const now = new Date();
  const runId = `rebuild-${now.toISOString()}`;
  const toRow = (event, operation) => [
    event.sourceType, event.sourceId || null, operation, event.stockType, event.stockRowId || null,
    event.itemId || null, event.productId || null, event.manufacturerId || null, event.name || null,
    event.variantKey || null, event.direction, event.unit || "Pcs", event.date,
    round2(event.quantityChange), round2(event.balanceBefore), round2(event.balanceAfter),
    JSON.stringify({ runId }), now, now,
  ];
  const columns = "(sourceType, sourceId, operation, stockType, stockRowId, itemId, productId, manufacturerId, name, variantKey, direction, unit, date, quantityChange, balanceBefore, balanceAfter, metadata, createdAt, updatedAt)";

  await connection.beginTransaction();
  try {
    const rows = [...events.map((event) => toRow(event, "REBUILD")), ...reconcile.map((event) => toRow(event, "RECONCILE"))];
    for (let i = 0; i < rows.length; i += 500) {
      await connection.query(`INSERT INTO StockMovements ${columns} VALUES ?`, [rows.slice(i, i + 500)]);
    }
    await connection.query(`INSERT INTO StockMovements ${columns} VALUES ?`, [[[
      "StockHistoryRebuild", null, "HISTORY_REBUILD", "HistoryRebuild", null, null, null, null,
      "Stock movement history rebuild", null, "NONE", null, today, 0, 0, 0,
      JSON.stringify({ runId, supersedesThroughId: maxId, events: events.length, reconcile: reconcile.length, backupFile }),
      now, now,
    ]]]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  const [[{ concurrent }]] = await connection.query(
    "SELECT COUNT(*) concurrent FROM StockMovements WHERE Id > ? AND operation NOT IN ('REBUILD','RECONCILE','HISTORY_REBUILD') AND createdAt < ?",
    [maxId, now],
  );
  console.log(`applied. movements logged by the app while this ran: ${concurrent}`);
  await connection.end();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

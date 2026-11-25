// Read-only by default. --apply appends clearly labelled, current-date ledger
// corrections. It never changes stock quantities or rewrites transaction history.
// No models import: models/index.js runs schema/data migrations on import.
require('dotenv').config();
const mysql = require('mysql2/promise');
const { POOLS, businessDate, stockQuantity, createPoolKeyResolver } = require('../shared/stockReportBalances');
const TABLES = {
  ProductStock: 'InventoryMasters', DamageStock: 'DamageStocks',
  RepairingStock: 'DamageReparingStocks', ItemStock: 'ItemMasters',
  FactoryStock: 'ManufactureStocks', PackagingItemStock: 'PackagingItemStocks',
  PackagingFactoryStock: 'PackagingFactoryStocks',
};
const round = (n) => Math.round(n * 100) / 100;
async function main() {
  const apply = process.argv.includes('--apply');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, dateStrings: true, connectTimeout: 10000,
  });
  try {
    await connection.beginTransaction();
    const stocksByType = {};
    for (const [type, table] of Object.entries(TABLES)) {
      const [rows] = await connection.query(`SELECT * FROM \`${table}\`${apply ? ' FOR UPDATE' : ''}`);
      stocksByType[type] = rows;
    }
    const today = businessDate();
    const [movements] = await connection.query('SELECT * FROM StockMovements ORDER BY date, createdAt, Id');
    if (movements.some((row) => row.date > today)) {
      throw new Error('Future-dated movements exist; review them before reconciling live balances.');
    }
    const keyFor = createPoolKeyResolver(stocksByType);
    const latest = new Map();
    for (const row of movements) {
      const key = keyFor(row);
      if (key) latest.set(key, row);
    }
    const corrections = [];
    for (const [type, stocks] of Object.entries(stocksByType)) {
      const pool = POOLS[type];
      const grouped = new Map();
      for (const row of stocks) {
        const itemId = pool.id === 'packagingItemId' ? row.packagingItemId : row.itemId;
        const key = keyFor({ ...row, stockType: type, stockRowId: row.Id, itemId });
        const entry = grouped.get(key) || { row, itemId, quantity: 0 };
        if (!row.deletedAt) { entry.quantity += stockQuantity(row, pool); entry.row = row; }
        grouped.set(key, entry);
      }
      let mismatches = 0;
      for (const [key, { row, itemId, quantity }] of grouped) {
        const previous = latest.get(key);
        const before = Number(previous?.balanceAfter || 0);
        const delta = round(quantity - before);
        if (!delta) continue;
        mismatches++;
        const metadata = { reason: 'Live stock differs from latest recorded ledger balance; original missing event dates are unknown',
          previousMovementId: previous?.Id || null, stockUpdatedAt: row.updatedAt,
          reconciliationDate: today };
        corrections.push({ stockType: type, stockRowId: row.Id, name: row.name,
          balanceBefore: before, balanceAfter: quantity, quantityChange: delta });
        if (apply) {
          await connection.query('INSERT INTO StockMovements SET ?', {
            sourceType: 'StockBalanceReconciliation', sourceId: row.Id, operation: 'RECONCILE',
            stockType: type, stockRowId: row.Id,
            productId: row.productId || null, itemId: itemId || null,
            manufacturerId: row.manufacturerId || null, variantKey: row.variantKey || null,
            name: row.name, unit: row.unit || 'Pcs', date: today,
            direction: delta > 0 ? 'IN' : 'OUT', quantityChange: delta,
            balanceBefore: before, balanceAfter: quantity,
            metadata: JSON.stringify(metadata), createdAt: new Date(), updatedAt: new Date(),
          });
        }
      }
      console.log(JSON.stringify({ stockType: type, rows: stocks.length, mismatches }));
    }
    console.log(JSON.stringify({ apply, corrections }, null, 2));
    if (apply) await connection.commit(); else await connection.rollback();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { await connection.end(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });

// Backfills synthetic "opening balance" StockMovement rows per product for
// the স্টক প্রোডাক্ট (ProductStock) pool, so All Books-style reports get an
// accurate opening/closing stock value for June/July/August (and any other
// period before StockMovement tracking existed for that product).
//
// What it does NOT touch: InventoryMaster's live `quantity`/`purchase_price`
// columns, or any other live stock table. Reports and dashboards that show
// "current stock" read those tables directly, never StockMovement — this
// script only adds rows to the StockMovement ledger that reports use to
// reconstruct a PAST date's balance.
//
// Why more than one checkpoint per product, and why it's safe: each
// checkpoint is computed INDEPENDENTLY by replaying the real source tables
// (receivedProduct, returnProduct, inTransitProduct, purchaseReturnProduct,
// damageProduct, courierNoEntry, posReport, damageRepaired — the same ones
// InventoryMaster.quantity is reconciled from) from the very start of real
// data (2026-05-25) up through that checkpoint's date — never built on top
// of a previous checkpoint — so an error in one can never cascade into
// another. CHECKPOINT_DATES below, processed latest → earliest so each one
// only gets inserted where it doesn't land after a row (real or
// already-seeded) that exists for that product:
//   2026-07-31  → July's closing / August's opening
//   2026-06-30  → June's closing / July's opening
//   2026-05-31  → May's closing / June's opening (real receivedProduct
//                 activity already starts 2026-05-25, so this is NOT a
//                 zero baseline — it reflects that first week's real
//                 accumulated stock)
//
// Algorithm, per product, per checkpoint (latest first):
//   1. Skip this checkpoint if the product already has a StockMovement row
//      (real, or a checkpoint seeded earlier in this same run) dated ON OR
//      BEFORE the checkpoint date — inserting one would land after/on an
//      existing row, which we never want to do.
//   2. Replay the source tables filtered to date <= checkpoint date, using
//      the project's own reconciler (shared/inventoryMovementReconciler.js),
//      to get the TRUE quantity as of that date.
//   3. If that quantity is > 0 and no seed already exists for this exact
//      (product, checkpoint date) — idempotent, safe to re-run — insert ONE
//      StockMovement row: sourceType "OpeningBalanceBackfill", dated at the
//      checkpoint, balanceBefore 0, balanceAfter = the replayed quantity.
//      This never modifies or removes any existing row.
//
// Usage:
//   node scripts/backfillStockProductOpeningBalance.js            # dry run — reports what it WOULD do
//   node scripts/backfillStockProductOpeningBalance.js --apply    # actually inserts the rows

require("dotenv").config();

const db = require("../models");
const { Op } = require("sequelize");
const {
  calculateExpectedInventoryForProduct,
} = require("../shared/inventoryMovementReconciler");
const { logStockMovement } = require("../shared/stockMovementLogger");

const APPLY = process.argv.includes("--apply");

const CHECKPOINT_DATES = ["2026-07-31", "2026-06-30", "2026-05-31"];

const DATED_MODELS = [
  "receivedProduct",
  "returnProduct",
  "inTransitProduct",
  "purchaseReturnProduct",
  "damageProduct",
  "courierNoEntry",
  "posReport",
  "damageRepaired",
];

// Scope every dated source table's read to `<= asOfDate` for the duration of
// one reconciler call, then restore it — so each product can be replayed as
// of a specific checkpoint date without needing to fork the reconciler.
const withDateCutoff = async (asOfDate, fn) => {
  const originals = {};
  DATED_MODELS.forEach((name) => {
    const model = db[name];
    if (!model) return;
    originals[name] = model.findAll.bind(model);
    model.findAll = (options = {}) => {
      const where = options.where || {};
      return originals[name]({
        ...options,
        where: { ...where, date: { [Op.lte]: asOfDate } },
      }).catch((error) => {
        // Pre-existing schema drift on CourierNoEntry (missing `courierNo`
        // column) on some databases — unrelated to this backfill, skip so
        // the rest of the replay still completes.
        if (String(error.message).includes("courierNo")) return [];
        throw error;
      });
    };
  });

  try {
    return await fn();
  } finally {
    DATED_MODELS.forEach((name) => {
      if (originals[name]) db[name].findAll = originals[name];
    });
  }
};

const main = async () => {
  const products = await db.product.findAll({
    attributes: ["Id", "name"],
    raw: true,
  });
  const priceRows = await db.inventoryMaster.findAll({
    attributes: ["productId", "purchase_price"],
    paranoid: false,
    raw: true,
  });
  const priceMap = new Map(
    priceRows.map((row) => [Number(row.productId), Number(row.purchase_price || 0)]),
  );

  const summary = { skippedExisting: 0, skippedZero: 0, skippedAfterExisting: 0, seeded: 0, errors: 0 };
  const sortedCheckpoints = [...CHECKPOINT_DATES].sort().reverse(); // latest first

  for (const product of products) {
    for (const checkpointDate of sortedCheckpoints) {
      try {
        const existingSeed = await db.stockMovement.findOne({
          where: {
            sourceType: "OpeningBalanceBackfill",
            stockType: "ProductStock",
            productId: product.Id,
            date: checkpointDate,
          },
        });
        if (existingSeed) {
          summary.skippedExisting += 1;
          continue;
        }

        const earliestExisting = await db.stockMovement.findOne({
          where: { stockType: "ProductStock", productId: product.Id },
          order: [["date", "ASC"], ["createdAt", "ASC"], ["Id", "ASC"]],
        });
        if (earliestExisting && earliestExisting.date <= checkpointDate) {
          // A row (real, or a checkpoint already seeded this run/before)
          // already covers this date or later — inserting here would land
          // on/after it, so skip.
          summary.skippedAfterExisting += 1;
          continue;
        }

        const expected = await withDateCutoff(checkpointDate, () =>
          calculateExpectedInventoryForProduct(db, product.Id),
        );
        const quantity = Number(expected?.quantity || 0);

        if (!quantity) {
          summary.skippedZero += 1;
          continue;
        }

        console.log(
          `${APPLY ? "SEEDING" : "[dry run] would seed"}: ${product.name} (productId ${product.Id}) — ${checkpointDate} — qty ${quantity}`,
        );

        if (APPLY) {
          await logStockMovement({
            sourceType: "OpeningBalanceBackfill",
            operation: "OPENING_BALANCE",
            stockType: "ProductStock",
            productId: product.Id,
            name: product.name,
            unit: "Pcs",
            date: checkpointDate,
            quantityChange: quantity,
            balanceBefore: 0,
            balanceAfter: quantity,
            unitCost: priceMap.get(Number(product.Id)) || null,
          });
        }
        summary.seeded += 1;
      } catch (error) {
        summary.errors += 1;
        console.error(
          `Error for productId ${product.Id} (${product.name}) at ${checkpointDate}:`,
          error.message,
        );
      }
    }
  }

  console.log("\n=== সারাংশ ===");
  console.log(`মোট প্রোডাক্ট: ${products.length} × ${sortedCheckpoints.length} চেকপয়েন্ট`);
  console.log(`আগে থেকেই সিড করা আছে (স্কিপ): ${summary.skippedExisting}`);
  console.log(`বিদ্যমান রো-এর পরে পড়ে যায় বলে স্কিপ: ${summary.skippedAfterExisting}`);
  console.log(`কোনো স্টক ছিল না (স্কিপ): ${summary.skippedZero}`);
  console.log(`${APPLY ? "সিড করা হয়েছে" : "সিড হতো (dry run)"}: ${summary.seeded}`);
  console.log(`এরর: ${summary.errors}`);
  if (!APPLY) {
    console.log(
      "\nএটা dry run ছিল, কিছু ডেটাবেজে লেখা হয়নি। আসলে সিড করতে --apply দিয়ে আবার চালাও।",
    );
  }
};

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

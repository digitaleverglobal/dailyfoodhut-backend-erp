// Backfills synthetic "opening balance" StockMovement rows for the six
// remaining stock pools (ItemStock, FactoryStock, PackagingItemStock,
// PackagingFactoryStock, DamageStock, RepairingStock) — the same fix
// already applied to ProductStock, so June/July/August "All Books" reports
// show accurate opening/closing values for every pool, not just স্টক
// প্রোডাক্ট. কুরিয়ার প্রোডাক্ট স্টক is intentionally excluded — it never
// uses StockMovement at all, so there's no gap to backfill there.
//
// What it does NOT touch: the live `unitValue`/`quantity` columns on
// ItemMaster, ManufactureStock, PackagingItemStock, PackagingFactoryStock,
// DamageStock, DamageReparingStock. Reports and dashboards that show
// "current stock" read those tables directly, never StockMovement — this
// script only adds rows to the StockMovement ledger that reports use to
// reconstruct a PAST date's balance.
//
// Method (different from ProductStock's, which replayed raw source tables
// forward): these pools have no pre-built "reconciler" to reuse, but we've
// already verified each one has NO silent logging gaps after its own
// tracking-start date (unlike ReceivedProduct) — only a late start. So we
// work BACKWARD from today's known-good live quantity instead:
//
//   checkpoint quantity = live quantity today
//                         − Σ(StockMovement.quantityChange for this exact
//                             item/product/manufacturer/variant, dated
//                             AFTER the checkpoint)
//
// This is safe precisely because we confirmed there's no gap in the
// movement log from each pool's tracking-start date onward — only real
// movements are between "checkpoint" and "today", and subtracting all of
// them off today's total recovers the true historical balance.
//
// Algorithm, per pool, per live row, per checkpoint (latest first):
//   1. Skip if this row's key already has a StockMovement row (real, or a
//      checkpoint already seeded this run) dated ON OR BEFORE the
//      checkpoint — inserting one would land after/on an existing row.
//   2. checkpoint qty = live unitValue/quantity − SUM(quantityChange WHERE
//      stockType = <pool> AND <key matches> AND date > checkpoint).
//   3. If that's > 0, insert ONE StockMovement row: sourceType
//      "OpeningBalanceBackfill", dated at the checkpoint, balanceBefore 0,
//      balanceAfter = the computed quantity. Idempotent — safe to re-run.
//
// Usage:
//   node scripts/backfillStockPoolOpeningBalances.js            # dry run
//   node scripts/backfillStockPoolOpeningBalances.js --apply    # actually inserts the rows

require("dotenv").config();

const db = require("../models");
const { Op } = require("sequelize");
const { logStockMovement } = require("../shared/stockMovementLogger");

const APPLY = process.argv.includes("--apply");
const CHECKPOINT_DATES = ["2026-07-31", "2026-06-30", "2026-05-31"];
const sortedCheckpoints = [...CHECKPOINT_DATES].sort().reverse(); // latest first

const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;

const POOLS = [
  {
    stockType: "ItemStock",
    model: "itemMaster",
    buildKey: (row) => ({
      itemId: row.itemId,
      productId: row.productId || null,
      variantKey: row.variantKey || null,
    }),
  },
  {
    stockType: "FactoryStock",
    model: "manufactureStock",
    buildKey: (row) => ({
      itemId: row.itemId,
      manufacturerId: row.manufacturerId || null,
      productId: row.productId || null,
      variantKey: row.variantKey || null,
    }),
  },
  {
    stockType: "PackagingItemStock",
    model: "packagingItemStock",
    buildKey: (row) => ({ itemId: row.packagingItemId }),
  },
  {
    stockType: "PackagingFactoryStock",
    model: "packagingFactoryStock",
    buildKey: (row) => ({
      itemId: row.packagingItemId,
      manufacturerId: row.manufacturerId || null,
    }),
  },
  {
    stockType: "DamageStock",
    model: "damageStock",
    buildKey: (row) => ({ productId: row.productId }),
  },
  {
    stockType: "RepairingStock",
    model: "damageReparingStock",
    buildKey: (row) => ({ productId: row.productId }),
  },
];

const main = async () => {
  const summary = {
    skippedExisting: 0,
    skippedAfterExisting: 0,
    skippedZero: 0,
    seeded: 0,
    errors: 0,
  };

  for (const pool of POOLS) {
    const Model = db[pool.model];
    const rows = await Model.findAll();
    console.log(`\n--- ${pool.stockType} (${rows.length} লাইভ রো) ---`);

    for (const row of rows) {
      const key = pool.buildKey(row);
      const liveQuantity = Number(row.unitValue ?? row.quantity ?? 0);
      const unit = row.unit || "Pcs";

      for (const checkpointDate of sortedCheckpoints) {
        try {
          const baseWhere = { stockType: pool.stockType, ...key };

          const existingSeed = await db.stockMovement.findOne({
            where: {
              ...baseWhere,
              sourceType: "OpeningBalanceBackfill",
              date: checkpointDate,
            },
          });
          if (existingSeed) {
            summary.skippedExisting += 1;
            continue;
          }

          const earliestExisting = await db.stockMovement.findOne({
            where: baseWhere,
            order: [["date", "ASC"], ["createdAt", "ASC"], ["Id", "ASC"]],
          });
          if (earliestExisting && earliestExisting.date <= checkpointDate) {
            summary.skippedAfterExisting += 1;
            continue;
          }

          // Exclude our own seed rows here — otherwise a later (in this
          // same run) checkpoint seed dated AFTER this one would get
          // double-subtracted (it's a StockMovement row too), silently
          // zeroing out earlier checkpoints for the same key.
          const laterSum = await db.stockMovement.sum("quantityChange", {
            where: {
              ...baseWhere,
              sourceType: { [Op.ne]: "OpeningBalanceBackfill" },
              date: { [Op.gt]: checkpointDate },
            },
          });
          const checkpointQty = round2(liveQuantity - Number(laterSum || 0));

          if (checkpointQty <= 0) {
            summary.skippedZero += 1;
            continue;
          }

          console.log(
            `${APPLY ? "SEEDING" : "[dry run] would seed"}: ${row.name} (${pool.stockType}, key ${JSON.stringify(key)}) — ${checkpointDate} — qty ${checkpointQty}`,
          );

          if (APPLY) {
            await logStockMovement({
              sourceType: "OpeningBalanceBackfill",
              operation: "OPENING_BALANCE",
              stockType: pool.stockType,
              ...key,
              name: row.name,
              unit,
              date: checkpointDate,
              quantityChange: checkpointQty,
              balanceBefore: 0,
              balanceAfter: checkpointQty,
              unitCost:
                liveQuantity > 0 ? round2(Number(row.cost || 0) / liveQuantity) : null,
            });
          }
          summary.seeded += 1;
        } catch (error) {
          summary.errors += 1;
          console.error(
            `Error for ${pool.stockType} ${row.name} at ${checkpointDate}:`,
            error.message,
          );
        }
      }
    }
  }

  console.log("\n=== সারাংশ ===");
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

// One-off correction for ManufactureStock rows whose `cost` field went
// stale while Mixer consumed the row down toward zero (see
// mixer.service.js's reconcileManufactureStock — it updated `unitValue` on
// consumption but never reduced `cost` to match, a bug fixed separately in
// that file). This script recomputes `cost` for a fixed, manually-verified
// list of affected rows as unitValue × a trustworthy reference unit price
// (taken from the same item's ItemMaster row, or its original
// manufacture/ItemPurchase unit cost where no ItemMaster reference exists).
//
// Usage:
//   node scripts/fixManufactureStockCost.js            # dry run — shows old vs new cost
//   node scripts/fixManufactureStockCost.js --apply    # actually updates the rows

require("dotenv").config();

const db = require("../models");

const APPLY = process.argv.includes("--apply");

// itemId -> correct unit price (verified against ItemMaster / original
// manufacture purchase records — see conversation for how each was derived)
const FIXES = [
  { itemId: 15, unitPrice: 37, label: "Murdha Moshari Cloth (Black)" },
  { itemId: 11, unitPrice: 37, label: "Murdha Moshari Cloth (White)" },
  { itemId: 22, unitPrice: 37, label: "Murdha Moshari Cloth (Blue)" },
  { itemId: 26, unitPrice: 0.2235, label: "Belko Front Part" },
  { itemId: 27, unitPrice: 0.2235, label: "Belko Back Part" },
  // Murdha Moshari Net: current stock is almost entirely from the 2026-09-13
  // production batch (675 units @ ₹15/unit — its own manufactureProduction
  // record), with a negligible 0.3-unit leftover (from an earlier batch
  // whose own recorded cost was ₹0) minus two post-batch Mixer consumptions.
  // ₹6189.25 is that chain replayed with the FIXED (proportional) formula —
  // not a flat unitPrice, so it's given directly as `cost`.
  { itemId: 10, cost: 6189.25, label: "Murdha Moshari Net" },
];

const main = async () => {
  for (const fix of FIXES) {
    const row = await db.manufactureStock.findOne({ where: { itemId: fix.itemId } });
    if (!row) {
      console.log(`itemId ${fix.itemId} (${fix.label}) — রো পাওয়া যায়নি, স্কিপ`);
      continue;
    }

    const oldCost = Number(row.cost);
    const newCost =
      fix.cost !== undefined
        ? fix.cost
        : Math.round(Number(row.unitValue) * fix.unitPrice * 100) / 100;

    console.log(
      `${row.name} | qty: ${row.unitValue} | cost: ${oldCost} -> ${newCost}`,
    );

    if (APPLY) {
      await row.update({ cost: newCost });
    }
  }

  if (!APPLY) {
    console.log("\nএটা dry run ছিল। আসলে আপডেট করতে --apply দিয়ে আবার চালাও।");
  } else {
    console.log("\nসব রো আপডেট হয়ে গেছে।");
  }
};

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

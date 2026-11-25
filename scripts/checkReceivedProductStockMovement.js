// Read-only diagnostic: checks whether recent ReceivedProduct purchases are
// actually generating matching StockMovement rows (sourceType:
// "ReceivedProduct", stockType: "ProductStock"). The logging code has
// existed since 2026-08-29, but real purchases created since then (including
// today) show zero matching StockMovement rows — this script is meant to be
// re-run right after a server restart/redeploy to confirm whether that gap
// is now closed, or to spot-check at any time.
//
// Usage:
//   node scripts/checkReceivedProductStockMovement.js [minutes]
//
//   minutes  How far back to look for receivedProduct rows (default 60).
//            Use a bigger window (e.g. 1440 for a day) if you're checking
//            a while after the restart rather than right after it.
//
// This script only reads data — it never creates, updates, or deletes
// anything, so it's safe to run against production.

require("dotenv").config();

const db = require("../models");
const { Op } = require("sequelize");

const main = async () => {
  const minutes = Number(process.argv[2]) || 60;
  const since = new Date(Date.now() - minutes * 60 * 1000);

  const recentPurchases = await db.receivedProduct.findAll({
    where: { createdAt: { [Op.gte]: since } },
    attributes: ["Id", "productId", "name", "quantity", "createdAt"],
    order: [["createdAt", "DESC"]],
    raw: true,
  });

  if (!recentPurchases.length) {
    console.log(
      `গত ${minutes} মিনিটে কোনো নতুন receivedProduct এন্ট্রি পাওয়া যায়নি।`,
    );
    console.log(
      "একটা টেস্ট ক্রয় এন্ট্রি (Received Product) তৈরি করে আবার চালাও, অথবা --minutes বাড়িয়ে দাও।",
    );
    process.exit(0);
  }

  const productIds = [
    ...new Set(recentPurchases.map((row) => Number(row.productId))),
  ];

  const movements = await db.stockMovement.findAll({
    where: {
      sourceType: "ReceivedProduct",
      stockType: "ProductStock",
      productId: { [Op.in]: productIds },
      createdAt: { [Op.gte]: since },
    },
    attributes: ["productId", "quantityChange", "createdAt"],
    raw: true,
  });

  console.log(
    `গত ${minutes} মিনিটে ${recentPurchases.length}টা receivedProduct এন্ট্রি পাওয়া গেছে:\n`,
  );

  let allOk = true;
  recentPurchases.forEach((purchase) => {
    const matched = movements.filter(
      (movement) => Number(movement.productId) === Number(purchase.productId),
    );
    const ok = matched.length > 0;
    if (!ok) allOk = false;

    const label = purchase.name || `productId ${purchase.productId}`;
    const status = ok
      ? "StockMovement লগ হয়েছে ✅"
      : "StockMovement লগ হয়নি ❌";
    console.log(
      `  Id ${purchase.Id} — ${label} — qty ${purchase.quantity} — ${purchase.createdAt.toISOString()} — ${status}`,
    );
  });

  console.log("");
  if (allOk) {
    console.log(
      "✅ সব ঠিক আছে — এই সময়ের প্রতিটা receivedProduct এন্ট্রির জন্যই StockMovement লগ হয়েছে।",
    );
  } else {
    console.log(
      "❌ এখনো সমস্যা আছে — কিছু receivedProduct এন্ট্রির জন্য StockMovement লগ হয়নি।",
    );
    console.log(
      "   সার্ভারটা সত্যিই রিস্টার্ট/রিডিপ্লয় হয়েছে কিনা আরেকবার নিশ্চিত হও (কোড ঠিক আছে, কিন্তু পুরনো প্রসেস চললে এই সমস্যাই হয়)।",
    );
  }
};

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

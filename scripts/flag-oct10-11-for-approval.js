// One-off (2026-10-11): put the holygift transactions entered on 10–11 Oct 2026
// (Bangladesh time) back into Waiting for Approval. Only rows that are Active
// now; masters (Product, Item) and Supplier History (Paid/Unpaid status) are
// left alone. Approve → Active, Reject → removed (stock reversed by the module).
// Run from the backend folder:
//   node scripts/flag-oct10-11-for-approval.js
const { Op } = require("sequelize");
const db = require("../models");

const MODEL_KEYS = ["cashInOut", "receivedProduct", "manufacture", "mixer", "stockAdjustment", "supplier"];
// BD 2026-10-10 00:00 → 2026-10-12 00:00
const FROM = new Date("2026-10-09T18:00:00Z");
const TO = new Date("2026-10-11T18:00:00Z");

(async () => {
  if (process.env.DB_NAME !== "u280756391_holygift") {
    console.log(`Refusing to run: .env points at ${process.env.DB_NAME}, not u280756391_holygift`);
    process.exit(1);
  }
  let total = 0;
  for (const modelKey of MODEL_KEYS) {
    const where = { status: "Active", createdAt: { [Op.gte]: FROM, [Op.lt]: TO } };
    const rows = await db[modelKey].findAll({ where, attributes: ["Id"], raw: true });
    if (!rows.length) continue;
    // Static update: no per-row hooks, so stock and costs are not touched.
    await db[modelKey].update({ status: "Pending" }, { where: { Id: { [Op.in]: rows.map((row) => row.Id) } } });
    total += rows.length;
    console.log(`${modelKey.padEnd(16)} ${rows.length} → Pending  (Id ${rows.map((row) => row.Id).join(", ")})`);
  }
  console.log(`total ${total} sent to Waiting for Approval`);
  process.exit(0);
})().catch((error) => {
  console.error("CRASH", error.message);
  process.exit(1);
});

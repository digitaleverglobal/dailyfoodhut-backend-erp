// One-off (2026-10-11): approve pending new entries and already-saved edits on
// the holygift DB as superAdmin #8. Left for a person to decide:
//  - every delete request (they remove real Cash In/Out / Ledger rows),
//  - anything requested or entered on 10–11 Oct 2026.
// Run from the backend folder:
//   node scripts/approve-pending-holygift.js
const db = require("../models");

const APPROVER_ID = 8;
const REVIEW_DATES = new Set(["2026-10-10", "2026-10-11"]);
const bdDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }) : null;

(async () => {
  if (process.env.DB_NAME !== "u280756391_holygift") {
    console.log(`Refusing to run: .env points at ${process.env.DB_NAME}, not u280756391_holygift`);
    process.exit(1);
  }
  require("../app/routes"); // registers the workflow modules
  const ApprovalService = require("../app/modules/approval/approval.service");
  const approver = await db.user.findOne({ where: { Id: APPROVER_ID }, raw: true });

  const { items } = await ApprovalService.listPending(approver);
  const todo = [];
  for (const item of items) {
    if (item.action === "Delete") continue;
    const row = await db[item.modelKey].findOne({ where: { Id: item.recordId }, raw: true });
    const dates = [bdDate(item.requestedAt), bdDate(row?.createdAt), row?.date ? String(row.date).slice(0, 10) : null];
    if (dates.some((date) => REVIEW_DATES.has(date))) continue;
    todo.push(item);
  }
  console.log(`pending ${items.length}, approving ${todo.length}`);

  const done = {};
  const failed = [];
  for (const item of todo) {
    try {
      const result = await ApprovalService.approve(item.key, approver, null);
      const label = `${item.entityLabel} | ${item.action} → ${result.status}`;
      done[label] = (done[label] || 0) + 1;
    } catch (error) {
      failed.push(`${item.key}: ${error.message}`);
    }
  }

  Object.entries(done)
    .sort()
    .forEach(([label, count]) => console.log(String(count).padStart(4), label));
  console.log(`failed ${failed.length}`);
  failed.forEach((line) => console.log("  ", line));
  const left = (await ApprovalService.listPending(approver)).items;
  console.log(`still pending ${left.length}: ${left.map((item) => item.key).join(", ")}`);
  process.exit(0);
})().catch((error) => {
  console.error("CRASH", error.message);
  process.exit(1);
});

// One-off: approve everything waiting in Approvals on one database, except
//  - delete requests (they remove real rows — decided by a person), and
//  - anything entered/requested on the REVIEW_DATES (left for a person).
// New entries become Active in one update per menu; old already-saved edits
// lose their "[Approval pending for update]" marker. Edit requests stored in
// ApprovalRequests (if any) go through the normal approve path.
//
//   node scripts/approve-pending.js <expected DB_NAME> [--dry-run]
//   e.g. node scripts/approve-pending.js u280756391_kafela --dry-run
const { Op } = require("sequelize");
const db = require("../models");

// Status is not read by the stock/average-cost engines, so these status-only
// updates skip the model hooks (stock recount, re-costing) — on big tables
// that work timed out the remote connection.
const BATCH_SIZE = 200;
const REVIEW_DATES = new Set(["2026-10-10", "2026-10-11"]);
const LEGACY_UPDATE_MARKER = /\[Approval pending for update\]/;
const bdDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }) : null;

const [expectedDb, flag] = process.argv.slice(2);
const dryRun = flag === "--dry-run";

(async () => {
  if (!expectedDb || process.env.DB_NAME !== expectedDb) {
    console.log(`Refusing to run: .env points at ${process.env.DB_NAME}, expected ${expectedDb || "(none given)"}`);
    process.exit(1);
  }
  require("../app/routes"); // registers the workflow modules
  const ApprovalService = require("../app/modules/approval/approval.service");
  const { rebuildAssetsIfNeeded } = require("../app/modules/approval/approvalCore");
  const approver = await db.user.findOne({ where: { role: "superAdmin" }, order: [["Id", "ASC"]], raw: true });

  const { items } = await ApprovalService.listPending(approver);
  const reviewIdsByModel = {};
  const isReviewDate = async (item) => {
    if (!reviewIdsByModel[item.modelKey]) {
      const rows = await db[item.modelKey].findAll({
        where: { createdAt: { [Op.gte]: new Date("2026-10-09T18:00:00Z"), [Op.lt]: new Date("2026-10-11T18:00:00Z") } },
        attributes: ["Id"],
        raw: true,
      });
      reviewIdsByModel[item.modelKey] = new Set(rows.map((row) => row.Id));
    }
    return (
      reviewIdsByModel[item.modelKey].has(item.recordId) ||
      [bdDate(item.requestedAt), item.record?.date].some((date) => REVIEW_DATES.has(date))
    );
  };

  const createsByModel = {};
  const legacyUpdates = [];
  const requests = [];
  let skipped = 0;
  for (const item of items) {
    if (item.action === "Delete" || (await isReviewDate(item))) {
      skipped += 1;
      continue;
    }
    if (item.key.startsWith("request-")) requests.push(item);
    else if (item.action === "Create") (createsByModel[item.modelKey] ||= []).push(item.recordId);
    else legacyUpdates.push(item);
  }

  const createCount = Object.values(createsByModel).reduce((sum, ids) => sum + ids.length, 0);
  console.log(`pending ${items.length} | skip ${skipped} (deletes + review dates) | approve ${createCount + legacyUpdates.length + requests.length}`);
  Object.entries(createsByModel).forEach(([modelKey, ids]) => console.log(`  new entries  ${modelKey.padEnd(28)} ${ids.length}`));
  console.log(`  old saved edits ${legacyUpdates.length}, edit requests ${requests.length}`);
  if (dryRun) process.exit(0);

  for (const [modelKey, ids] of Object.entries(createsByModel)) {
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      await db[modelKey].update(
        { status: "Active" },
        { where: { Id: { [Op.in]: ids.slice(i, i + BATCH_SIZE) }, status: "Pending" } },
      );
    }
    await rebuildAssetsIfNeeded(modelKey);
    console.log(`done ${modelKey}`);
  }
  for (const item of legacyUpdates) {
    const Model = db[item.modelKey];
    const row = await Model.findOne({ where: { Id: item.recordId }, attributes: ["Id", "note"], raw: true });
    const patch = { status: "Active" };
    if (Model.rawAttributes.note && LEGACY_UPDATE_MARKER.test(String(row?.note || ""))) {
      patch.note = String(row.note).replace(LEGACY_UPDATE_MARKER, "").replace(/\s+/g, " ").trim() || null;
    }
    await Model.update(patch, { where: { Id: item.recordId }, hooks: false });
  }
  console.log(`done old saved edits`);
  for (const item of requests) {
    await ApprovalService.approve(item.key, approver, null);
  }

  const left = (await ApprovalService.listPending(approver)).items;
  console.log(`still pending ${left.length}`);
  process.exit(0);
})().catch((error) => {
  console.error("CRASH", error.message);
  process.exit(1);
});

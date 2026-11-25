require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { Op } = require("sequelize");
const db = require("../models");

const User = db.user;
const UserLogHistory = db.userLogHistory;

/**
 * Deletes (soft delete / paranoid) every user who:
 *   - is NOT superAdmin
 *   - has an email ending in "@kafela.com.bd"
 *   - has NEVER had a successful "login" action recorded in UserLogHistory
 *
 * Dry run by default. Set APPLY=1 to actually delete.
 * A JSON backup of every deleted row (including password hash) is written
 * to scripts/backups/ so the users can be restored later if needed.
 *
 *   node scripts/deleteNeverLoggedInKafelaUsers.js          # preview
 *   APPLY=1 node scripts/deleteNeverLoggedInKafelaUsers.js  # execute
 */
const run = async () => {
  const applyChanges = process.env.APPLY === "1";

  const loggedInUserIds = new Set(
    (
      await UserLogHistory.findAll({
        attributes: ["userId"],
        where: {
          action: "login",
          status: "success",
          userId: { [Op.ne]: null },
        },
        group: ["userId"],
        raw: true,
      })
    ).map((row) => Number(row.userId)),
  );

  const candidates = await User.findAll({
    where: {
      role: { [Op.ne]: "superAdmin" },
      Email: { [Op.like]: "%@kafela.com.bd" },
    },
    order: [["Id", "ASC"]],
    raw: true,
  });

  const targets = candidates.filter(
    (user) => !loggedInUserIds.has(Number(user.Id)),
  );

  console.log(`Candidates (@kafela.com.bd, non-superAdmin): ${candidates.length}`);
  console.log(`Never logged in -> to delete: ${targets.length}`);

  const byRole = {};
  const byStatus = {};
  targets.forEach((user) => {
    byRole[user.role || "(empty)"] = (byRole[user.role || "(empty)"] || 0) + 1;
    byStatus[user.status || "(none)"] =
      (byStatus[user.status || "(none)"] || 0) + 1;
  });
  console.log("By role:", JSON.stringify(byRole));
  console.log("By status:", JSON.stringify(byStatus));
  targets.forEach((user) => {
    const name = [user.FirstName, user.LastName]
      .map((part) => (part || "").trim())
      .filter(Boolean)
      .join(" ");
    console.log(
      `  #${user.Id}  ${name || "(no name)"}  <${user.Email}>  ${user.role}  ${user.status}`,
    );
  });

  if (!targets.length) {
    console.log("Nothing to do.");
    return;
  }

  if (!applyChanges) {
    console.log("\nDRY RUN. Re-run with APPLY=1 to soft-delete these users.");
    return;
  }

  const backupDir = path.join(__dirname, "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(
    backupDir,
    `deleted-users-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        deletedAt: new Date().toISOString(),
        reason: "never logged in + @kafela.com.bd",
        count: targets.length,
        users: targets,
      },
      null,
      2,
    ),
  );
  console.log(`\nBackup written: ${backupPath}`);

  const ids = targets.map((user) => user.Id);
  const deleted = await User.destroy({ where: { Id: { [Op.in]: ids } } });
  console.log(`Soft-deleted ${deleted} user(s).`);

  const stillVisible = await User.count({ where: { Id: { [Op.in]: ids } } });
  console.log(`Still visible (expect 0): ${stillVisible}`);
};

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

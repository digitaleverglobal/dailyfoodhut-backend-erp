require("dotenv").config();

const { Op } = require("sequelize");
const db = require("../models");

const Item = db.item;

const isBlank = (value) =>
  value === undefined || value === null || String(value).trim() === "";

const renameModels = [
  db.itemMaster,
  db.manufacture,
  db.manufactureStock,
  db.manufactureProduction,
  db.itemRequisition,
  db.stockAdjustment,
  db.stockMovement,
].filter(Boolean);

const syncItemNames = async () => {
  const itemId = process.env.ITEM_ID ? Number(process.env.ITEM_ID) : null;
  const itemName = String(process.env.ITEM_NAME || "").trim();
  const applyChanges = process.env.APPLY === "1";
  const allowAllItems = process.env.ALL_ITEMS === "1";

  if (!itemId && !itemName && !allowAllItems) {
    throw new Error("Set ITEM_ID or ITEM_NAME to sync one item. Set ALL_ITEMS=1 only for a full sync.");
  }

  const itemWhere = {};
  if (itemId) itemWhere.Id = itemId;
  if (itemName) itemWhere.name = itemName;

  const items = await Item.findAll({
    attributes: ["Id", "name"],
    where: allowAllItems && !itemId && !itemName ? undefined : itemWhere,
    paranoid: true,
    order: [["Id", "ASC"]],
  });

  if (!items.length) {
    console.log("No matching item found.");
    return;
  }

  let totalUpdated = 0;
  const mode = applyChanges ? "APPLY" : "DRY RUN";
  console.log(`Mode: ${mode}`);

  for (const item of items) {
    if (isBlank(item.name)) continue;

    const where = {
      itemId: item.Id,
      [Op.or]: [
        { name: { [Op.ne]: item.name } },
        { name: null },
        { name: "" },
      ],
    };

    for (const Model of renameModels) {
      const count = await Model.count({ where });
      if (count) {
        console.log(`${Model.name}: ${count} row(s) -> ${item.name}`);
      }

      if (applyChanges && count) {
        const [updated] = await Model.update(
          { name: item.name },
          { where, hooks: false },
        );
        totalUpdated += updated;
      } else {
        totalUpdated += count;
      }
    }
  }

  console.log(
    applyChanges
      ? `Synced item names. Updated rows: ${totalUpdated}`
      : `Dry run complete. Matching rows: ${totalUpdated}`,
  );
};

syncItemNames()
  .then(async () => {
    await db.sequelize.close();
  })
  .catch(async (error) => {
    console.error(error);
    try {
      await db.sequelize.close();
    } catch (_) {}
    process.exit(1);
  });

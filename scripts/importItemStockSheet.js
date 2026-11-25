// One-time import of "Item Stock.xlsx" (holygift, 2026-10-05): for each row
// find the Item (exact name, or the confirmed near-name below; otherwise a new
// Item is created), then set its Item Stock (ItemMasters) in-hand quantity and
// unit cost to the sheet's values.
//
// - Quantity is SET (physical count), unit Pcs; cost (total value) = qty × unit cost.
// - Writes go through the stock-logged ItemMaster service (DirectStockEdit movement).
// - A zero-quantity REVALUATION movement pins the average to the sheet's unit
//   cost, so the average cost engine doesn't blend it back.
//
// Dry run by default; pass --apply to write.
// Run: node scripts/importItemStockSheet.js "<path to xlsx>" [--apply]
const XLSX = require("xlsx");
const db = require("../models");
const ItemService = require("../app/modules/item/item.service");
const ItemMasterService = require("../app/modules/itemMaster/itemMaster.service");
const { businessDate } = require("../shared/stockReportBalances");
const { recomputeAverageCosts } = require("../shared/averageCostRunner");

const APPLY = process.argv.includes("--apply");
const FILE = process.argv.slice(2).find((arg) => !arg.startsWith("--"));

// Sheet name → existing Item name (confirmed by the user).
const NEAR_NAMES = {
  "1 kg ghee er cartoon": "1 KG Ghee Cartoon",
  "200 gm Ghee er fuel": "200 ghee er fuel",
  "200 gm Ghee er sticker": "200 ghee sticker",
  "10*12 Poli Lungir": "Lungi 10*12 poli",
  "500gm moshlar cartoon": "মুড়ি মাখার মসলা - ১/২ কেজি cartoon",
  "Half KG Ghee er sticker": "500 gm ghee sticker",
  "Half Kg khejurer Poli": "Khejurer Poli- 500 gm",
  "Khejurer Poli": "Khejurer Poli- 1Kg",
  "Gift Herican Light Cartoon": "Herican Light er cartoon",
};

const cleanName = (value) => String(value || "").replace(/\s+/g, " ").trim();
const matchKey = (value) =>
  cleanName(value)
    .normalize("NFC")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .toLowerCase();
const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;

const main = async () => {
  if (!FILE) throw new Error("Pass the xlsx path");
  await db.sequelize.authenticate();

  const sheet = XLSX.readFile(FILE);
  const rows = XLSX.utils
    .sheet_to_json(sheet.Sheets[sheet.SheetNames[0]], { header: 1, defval: null })
    .slice(1)
    .filter((row) => cleanName(row[0]));

  const items = await db.item.findAll({ attributes: ["Id", "name"], raw: true });
  const itemByKey = new Map(items.map((item) => [matchKey(item.name), item]));
  const nearByKey = new Map(
    Object.entries(NEAR_NAMES).map(([from, to]) => [matchKey(from), matchKey(to)]),
  );

  const report = [];
  for (const [rawName, rawQty, rawPrice] of rows) {
    const name = cleanName(rawName);
    const quantity = round2(Math.max(0, Number(rawQty) || 0));
    const unitCost = Math.max(0, Number(rawPrice) || 0);
    const cost = round2(quantity * unitCost);
    const line = { name, quantity, unitCost, item: "", actions: [] };
    report.push(line);

    let item = itemByKey.get(matchKey(name)) || itemByKey.get(nearByKey.get(matchKey(name)));
    if (!item) {
      line.actions.push("create item");
      if (APPLY) {
        item = (await ItemService.insertIntoDB({ name })).toJSON();
        itemByKey.set(matchKey(name), item);
      }
    } else {
      line.item = `${item.Id} ${item.name !== name ? item.name : ""}`.trim();
    }

    const stocks = item
      ? await db.itemMaster.findAll({ where: { itemId: item.Id }, order: [["Id", "ASC"]] })
      : [];
    if (stocks.length > 1) {
      line.actions.push(`SKIP: ${stocks.length} stock rows`);
      continue;
    }
    let stock = stocks[0];

    if (!stock) {
      line.actions.push(`create stock ${quantity} @ ${unitCost}`);
      if (APPLY) {
        stock = await ItemMasterService.insertIntoDB({
          name: item.name,
          itemId: item.Id,
          unit: "Pcs",
          unitValue: quantity,
          cost,
        });
      }
    } else {
      const currentQty = Number(stock.unitValue);
      const currentUnitCost = currentQty > 0 ? Number(stock.cost) / currentQty : 0;
      if (stock.unit !== "Pcs") line.actions.push(`unit ${stock.unit} → Pcs`);
      if (currentQty !== quantity) line.actions.push(`qty ${currentQty} → ${quantity}`);
      if (Math.abs(currentUnitCost - unitCost) > 0.0001) {
        line.actions.push(`unit cost ${round2(currentUnitCost)} → ${unitCost}`);
      }
      if (APPLY) {
        await ItemMasterService.updateOneFromDB(stock.Id, { unit: "Pcs", unitValue: quantity, cost });
        stock = await db.itemMaster.findByPk(stock.Id);
      }
    }

    if (APPLY) {
      await db.stockMovement.create({
        sourceType: "PriceRevaluation",
        sourceId: stock.Id,
        operation: "REVALUATION",
        stockType: "ItemStock",
        stockRowId: stock.Id,
        itemId: item.Id,
        name: stock.name,
        direction: "NONE",
        unit: stock.unit,
        date: businessDate(),
        quantityChange: 0,
        balanceBefore: Number(stock.unitValue),
        balanceAfter: Number(stock.unitValue),
        averageCostAfter: unitCost,
      });
    }
  }

  console.table(
    report.map((r) => ({
      name: r.name,
      qty: r.quantity,
      unitCost: r.unitCost,
      item: r.item,
      actions: r.actions.join("; ") || "-",
    })),
  );
  if (APPLY) {
    console.log("Recomputing average costs…");
    console.log(await recomputeAverageCosts());
  }
  console.log(APPLY ? "\nApplied." : "\nDry run only — pass --apply to write.");
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.sequelize.close();
  });

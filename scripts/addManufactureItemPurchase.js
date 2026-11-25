// Records the quantities from the "Manufacture Items" sheet as opening Item
// Purchase entries, for the items already created by
// scripts/addManufactureItemNames.js. Mirrors addCenturyStockItemPurchase.js.
//
// No price was given in the source sheet, so cost is left at 0 for every
// row — honest ("not recorded"), not invented. Items with 0 current stock
// are skipped (Item Purchase requires quantity > 0).
//
// Run: node scripts/addManufactureItemPurchase.js
const db = require("../models");
const ManufactureService = require("../app/modules/manufacture/manufacture.service");

const PURCHASE_DATE = "2026-09-12";

// [name, quantity] — quantity 0 rows are skipped (nothing to purchase).
const ROWS = [
  ["1 inchi Tap", 4],
  ["1 KG Ghee Cartoon", 628],
  ["1 Kg Modhu Bottle", 625],
  ["1 Kg Modhu Cartoon", 2000],
  ["1 Kg Shorisha fuler modhu Sticker", 4040],
  ["200 ghee er fuel", 372],
  ["200 ghee sticker", 1345],
  ["200 gm ghee er bottle", 400],
  ["200 gm ghee er cartoon", 50],
  ["250 gm Modhur Bottole", 1200],
  ["2X Lungi Cartoon", 0],
  ["3 Inchi Tap", 48],
  ["3X Lungi Cartoon", 0],
  ["500 gm ghee er cartoon", 250],
  ["8 Shik Chatar Cartoon", 20],
  ["Attor Dobe", 4160],
  ["Attor poli (Cap, 30 ml, spray, cardholder, big 2nd gen)", 16766],
  ["Attor Shishi", 8640],
  ["Bubble", 17],
  ["Camera+Earbud+Slim Earbud+Ultrapod Cartoon", 4000],
  ["Campaign Light + trimmer Cartoon", 0],
  ["Combo Modhu Cartoon", 3161],
  ["Combo Modhu Sticker", 14732],
  ["Coupon", 23112],
  ["Doi Maker Cartoon", 241],
  ["Gold Card", 2979],
  ["Grinder Cartoon", 100],
  ["Half KG Ghee Cartoon", 0],
  ["Half Kg Ghee er bottle", 100],
  ["HALF KG GHEE ER FUEL PAPER", 296],
  ["Half Kg Khejurer Bati", 500],
  ["Half Kg Modhu Bottle", 300],
  ["Half Kg Modhu Cartoon", 1350],
  ["Khejurer Bati", 750],
  ["Khejurer Poli", 11000],
  ["Medical Tap", 5],
  ["Mist Fan Cartoon", 0],
  ["Panjabir Poli", 1999],
  ["Shemair Packet", 722],
  ["Single 1 Kg Khejurer Bati", 100],
  ["Torch Light cartoon", 1800],
  ["Trimmer Cartoon", 1128],
  ["Turbo Fan Cartoon", 1221],
];

const main = async () => {
  await db.sequelize.authenticate();

  const created = [];
  const skippedZero = [];
  const failed = [];

  for (const [rawName, quantity] of ROWS) {
    const name = rawName.trim();
    if (!name) continue;
    if (!quantity || quantity <= 0) {
      skippedZero.push(name);
      continue;
    }

    const item = await db.item.findOne({ where: { name }, raw: true });
    if (!item) {
      failed.push({ name, message: "Item not found (run addManufactureItemNames.js first)" });
      console.log(`FAILED: ${name} -> Item not found`);
      continue;
    }

    try {
      await ManufactureService.insertIntoDB({
        itemId: item.Id,
        unit: "Pcs",
        unitValue: quantity,
        cost: 0,
        date: PURCHASE_DATE,
        note: "Opening stock import (Manufacture Items sheet)",
      });
      created.push(name);
      console.log(`purchased: ${name} — ${quantity}`);
    } catch (error) {
      failed.push({ name, message: error?.message || String(error) });
      console.log(`FAILED: ${name} -> ${error?.message || error}`);
    }
  }

  console.log(
    `\nDone. Purchased ${created.length}, skipped ${skippedZero.length} (0 current stock), failed ${failed.length}.`,
  );
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.sequelize.close();
  });

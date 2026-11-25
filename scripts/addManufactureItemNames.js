// One-time import: add these names as new manufacture Items (Manufacture >
// Item — raw-material catalog entries only, no stock/quantity set here).
// Skips any name that already exists (case/whitespace-insensitive), same
// rule as the normal "Add" form (ensureUniqueName).
//
// Run: node scripts/addManufactureItemNames.js
const db = require("../models");
const ItemService = require("../app/modules/item/item.service");

const NAMES = [
  "1 inchi Tap",
  "1 KG Ghee Cartoon",
  "1 Kg Modhu Bottle",
  "1 Kg Modhu Cartoon",
  "1 Kg Shorisha fuler modhu Sticker",
  "200 ghee er fuel",
  "200 ghee sticker",
  "200 gm ghee er bottle",
  "200 gm ghee er cartoon",
  "250 gm Modhur Bottole",
  "2X Lungi Cartoon",
  "3 Inchi Tap",
  "3X Lungi Cartoon",
  "500 gm ghee er cartoon",
  "8 Shik Chatar Cartoon",
  "Attor Dobe",
  "Attor poli (Cap, 30 ml, spray, cardholder, big 2nd gen)",
  "Attor Shishi",
  "Bubble",
  "Camera+Earbud+Slim Earbud+Ultrapod Cartoon",
  "Campaign Light + trimmer Cartoon",
  "Combo Modhu Cartoon",
  "Combo Modhu Sticker",
  "Coupon",
  "Doi Maker Cartoon",
  "Gold Card",
  "Grinder Cartoon",
  "Half KG Ghee Cartoon",
  "Half Kg Ghee er bottle",
  "HALF KG GHEE ER FUEL PAPER",
  "Half Kg Khejurer Bati",
  "Half Kg Modhu Bottle",
  "Half Kg Modhu Cartoon",
  "Khejurer Bati",
  "Khejurer Poli",
  "Medical Tap",
  "Mist Fan Cartoon",
  "Panjabir Poli",
  "Shemair Packet",
  "Single 1 Kg Khejurer Bati",
  "Torch Light cartoon",
  "Trimmer Cartoon",
  "Turbo Fan Cartoon",
];

const main = async () => {
  await db.sequelize.authenticate();

  const created = [];
  const skipped = [];
  const failed = [];

  for (const rawName of NAMES) {
    const name = rawName.trim();
    if (!name) continue;
    try {
      await ItemService.insertIntoDB({ name });
      created.push(name);
      console.log(`created: ${name}`);
    } catch (error) {
      if (error?.statusCode === 409) {
        skipped.push(name);
        console.log(`skipped (already exists): ${name}`);
      } else {
        failed.push({ name, message: error?.message || String(error) });
        console.log(`FAILED: ${name} -> ${error?.message || error}`);
      }
    }
  }

  console.log(
    `\nDone. Created ${created.length}, skipped ${skipped.length} (already existed), failed ${failed.length}.`,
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

// Records the "Century Stock" quantities as opening Item Purchase entries
// (route /item-purchase → manufacture module), for the items already
// created by scripts/addCenturyStockItems.js. This is what actually moves
// the quantity into Item Stock (and opens a FIFO cost layer) — just adding
// the Item name earlier did not.
//
// No price was given in the source sheet, so cost is left at 0 for every
// row — honest ("not recorded"), not invented. Items with 0 current stock
// are skipped (Item Purchase requires quantity > 0).
//
// Run: node scripts/addCenturyStockItemPurchase.js
const db = require("../models");
const ManufactureService = require("../app/modules/manufacture/manufacture.service");

const PURCHASE_DATE = "2026-09-12";

// [name, quantity] — quantity 0 rows are skipped (nothing to purchase).
const ROWS = [
  ["Wall heater", 4747],
  ["Wall Shower", 335],
  ["Bachine Heater", 179],
  ["Bachine Shower", 43],
  ["Shawl", 2823],
  ["Attor+Luxury", 4000],
  ["Jacket", 146],
  ["Hoodie", 1027],
  ["Spray", 145],
  ["Khejur", 63],
  ["Lungi", 252],
  ["Chocolet Gur", 0],
  ["Patali Gur", 0],
  ["Ajwa", 210],
  ["Mariom", 5.5],
  ["Tayefa", 246],
  ["Sukkari", 229],
  ["Torch", 62],
  ["1 KG Ghee", 128.6],
  ["Half Kg Ghee", 55],
  ["sunna box 40 with Gift", 3],
  ["sunna box 42 with Gift", 11],
  ["sunna box 44 with Gift", 42],
  ["Stand fan", 1],
  ["Mobile Stand", 100],
  ["Ultrapod", 39],
  ["Kettle", 5],
  ["lunch box 3ps", 0],
  ["Mobicom 200H 220HR", 0],
  ["Mobicom 200H", 32],
  ["MOBICOM E300", 2],
  ["JAYNAMAJ", 33],
  ["Juice Container", 3],
  ["Pearl Gift Box", 0],
  ["Khejur box part 2", 900],
  ["Khejur box part 1", 200],
  ["250 ghee", 0],
  ["Mabrum", 0],
  ["Medjool Dates", 1],
  ["মুড়ি মাখার মসলা - ১/২ কেজি", 19],
  ["মুড়ি মাখার মসলা - ১ কেজি", 1],
  ["ডেকো লাচ্ছা সেমাই", 0],
  ["sunna box 46 with Gift", 9],
  ["Smart Doi Maker - 1.7 L", 12],
  ["Semai cartoon", 1803],
  ["Mist Fan", 259],
  ["Half kg shemai", 0],
  ["200 gm ghee", 89],
  ["Luxury", 0],
  ["Osaka Food Grinder", 22],
  ["BMW - Umbrella", 8],
  ["30ml Spray VPBlood", 19],
  ["30ml Spray Dior Savage", 277],
  ["X10 Camping Flashlight", 700],
  ["wifi mini camera", 752],
  ["মধু - সুন্দরবনের মধু (১ কেজি)", 70],
  ["মধু - কালো জিড়া ফুলের মধু (১ কেজি)", 47.25],
  ["মধু - লিচুফুলের মধু (২ কেজি)", 0],
  ["মধু - লিচুফুলের মধু (১ কেজি)", 45.55],
  ["Airpods", 0],
  ["Card Holder", 40],
  ["T-Shirt XL", 0],
  ["Sunglass", 117],
  ["Pressure machine", 5],
  ["মাশরুম লাইট - Mashroom Light", 0],
  ["মধু - সরিষা ফুলের মধু (১ কেজি)", 127],
  ["8Shik BMW - Umbrella", 153],
  ["Second generation Airpod BIG", 18],
  ["2ND generation slim", 1934],
  ["Card Holder cikon", 19],
  ["30ml cool water", 72],
  ["30ml vampire blood", 106],
  ["30ml good girl", 20],
  ["30ml howasfire", 2],
  ["30ml miss Dior", 1],
  ["30ml Dunhil dessiere", 1],
  ["30ml Gucci flora", 20],
  ["30ml Tomy girl", 29],
  ["30ml angelica", 2],
  ["DJ-026 (চাপাতি - Chapati)", 122],
  ["DJ-038 (চাপাতি - Chapati)", 16],
  ["Solar Fan X16", 1],
  ["Solar Fan X16 cartoon", 34],
  ["ওয়াটারপ্রুফ রিপেয়ার টেপ", 682],
  ["Turbo Fan", 92],
  ["HTC Trimmer", 21],
  ["Mini Cooker", 3],
  ["30ml Spray Gucchi", 9],
  ["Authentic Raw Attor", 332],
  ["Cap", 0],
  ["(১ পিস) ৮ মুখের ১৯.৫ ইঞ্চি বড়ো সাইজের মাছ ধরার চাই", 50],
  ["Memory card 32gb", 150],
  ["Memory card 64gb", 47],
  ["Solar Light", 9],
  ["Alarm Lock - (পিতল)", 48],
  ["Alarm Lock - (প্লাস্টিক)", 52],
  ["10,000mAh Power Bank", 214],
  ["Elsha Achar Free(180gm)", 92],
  ["লাক্সারি ৪-ইন-১ পারফিউম সেট", 210],
  ["Gorur Achar (400 gm)", 3],
  ["Khejurer Achar (200gm)", 141],
  ["paris hilton", 5],
  ["hawas fire", 10],
  ["Kalojira achar", 0],
  ["Gift Lungi", 12452],
  ["Gift Herican Light", 1518],
  ["15ml VP", 50],
  ["15ml Dior", 0],
  ["15ml Gucci", 50],
  ["15ml hawas fire", 50],
  ["mouse Trap", 1200],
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
      failed.push({ name, message: "Item not found (run addCenturyStockItems.js first)" });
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
        note: "Opening stock import (Century Stock sheet)",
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

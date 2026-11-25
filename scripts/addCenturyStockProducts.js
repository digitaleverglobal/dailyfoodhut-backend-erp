// One-time import: add the product names from the "Century Stock" sheet as
// new Products (catalog entries only — no stock/quantity set here). Skips
// any name that already exists (case/whitespace-insensitive), same rule as
// the normal "Add Product" form (ensureUniqueName).
//
// Run: node scripts/addCenturyStockProducts.js
const db = require("../models");
const ProductService = require("../app/modules/product/product.service");

const NAMES = [
  "Wall heater",
  "Wall Shower",
  "Bachine Heater",
  "Bachine Shower",
  "Shawl",
  "Attor+Luxury",
  "Jacket",
  "Hoodie",
  "Spray",
  "Khejur",
  "Lungi",
  "Chocolet Gur",
  "Patali Gur",
  "Ajwa",
  "Mariom",
  "Tayefa",
  "Sukkari",
  "Torch",
  "1 KG Ghee",
  "Half Kg Ghee",
  "sunna box 40 with Gift",
  "sunna box 42 with Gift",
  "sunna box 44 with Gift",
  "Stand fan",
  "Mobile Stand",
  "Ultrapod",
  "Kettle",
  "lunch box 3ps",
  "Mobicom 200H 220HR",
  "Mobicom 200H",
  "MOBICOM E300",
  "JAYNAMAJ",
  "Juice Container",
  "Pearl Gift Box",
  "Khejur box part 2",
  "Khejur box part 1",
  "250 ghee",
  "Mabrum",
  "Medjool Dates",
  "মুড়ি মাখার মসলা - ১/২ কেজি",
  "মুড়ি মাখার মসলা - ১ কেজি",
  "ডেকো লাচ্ছা সেমাই",
  "sunna box 46 with Gift",
  "Smart Doi Maker - 1.7 L",
  "Semai cartoon",
  "Mist Fan",
  "Half kg shemai",
  "200 gm ghee",
  "Luxury",
  "Osaka Food Grinder",
  "BMW - Umbrella",
  "30ml Spray VPBlood",
  "30ml Spray Dior Savage",
  "X10 Camping Flashlight",
  "wifi mini camera",
  "মধু - সুন্দরবনের মধু (১ কেজি)",
  "মধু - কালো জিড়া ফুলের মধু (১ কেজি)",
  "মধু - লিচুফুলের মধু (২ কেজি)",
  "মধু - লিচুফুলের মধু (১ কেজি)",
  "Airpods",
  "Card Holder",
  "T-Shirt XL",
  "Sunglass",
  "Pressure machine",
  "মাশরুম লাইট - Mashroom Light",
  "মধু - সরিষা ফুলের মধু (১ কেজি)",
  "8Shik BMW - Umbrella",
  "Second generation Airpod BIG",
  "2ND generation slim",
  "Card Holder cikon",
  "30ml cool water",
  "30ml vampire blood",
  "30ml good girl",
  "30ml howasfire",
  "30ml miss Dior",
  "30ml Dunhil dessiere",
  "30ml Gucci flora",
  "30ml Tomy girl",
  "30ml angelica",
  "DJ-026 (চাপাতি - Chapati)",
  "DJ-038 (চাপাতি - Chapati)",
  "Solar Fan X16",
  "Solar Fan X16 cartoon",
  "ওয়াটারপ্রুফ রিপেয়ার টেপ",
  "Turbo Fan",
  "HTC Trimmer",
  "Mini Cooker",
  "30ml Spray Gucchi",
  "Authentic Raw Attor",
  "Cap",
  "(১ পিস) ৮ মুখের ১৯.৫ ইঞ্চি বড়ো সাইজের মাছ ধরার চাই",
  "Memory card 32gb",
  "Memory card 64gb",
  "Solar Light",
  "Alarm Lock - (পিতল)",
  "Alarm Lock - (প্লাস্টিক)",
  "10,000mAh Power Bank",
  "Elsha Achar Free(180gm)",
  "লাক্সারি ৪-ইন-১ পারফিউম সেট",
  "Gorur Achar (400 gm)",
  "Khejurer Achar (200gm)",
  "paris hilton",
  "hawas fire",
  "Kalojira achar",
  "Gift Lungi",
  "Gift Herican Light",
  "15ml VP",
  "15ml Dior",
  "15ml Gucci",
  "15ml hawas fire",
  "mouse Trap",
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
      await ProductService.insertIntoDB({ name });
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

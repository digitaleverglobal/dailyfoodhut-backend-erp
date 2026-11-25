// One-time sync of kafela Stock Product + Damage Stock to the warehouse count
// sheet "R15 স্বপ্ন পুরন - Sheet13.pdf" (2026-10-07).
//
// - Quantities are SET (physical count), not added.
// - Stock Product price → updatePriceFromDB (REVALUATION + average reset).
// - Damage Stock price → averageCost = unit price, purchase_price = qty × price
//   (its column is the total value), plus a REVALUATION movement.
// - A sheet price of 0 keeps the software price (user's choice).
// - Missing Products are created; rows in software but not on the sheet → 0.
// - Finally "Keep Current" so the reconciler keeps the counted quantity.
//
// Dry run by default; pass --apply to write.
// Run: node scripts/importKafelaStockSheet.js [--apply]
require("dotenv").config();
const { Sequelize } = require("sequelize");
// Don't let loading the models run sync()/ensure* against the database.
Sequelize.prototype.sync = () => new Promise(() => {});
const db = require("../models");
const ProductService = require("../app/modules/product/product.service");
const InventoryMasterService = require("../app/modules/inventoryMaster/inventoryMaster.service");
const { createWithStockLog, updateWithStockLog } = require("../shared/directStockEdit");
const { recomputeAverageCosts } = require("../shared/averageCostRunner");
const { businessDate } = require("../shared/stockReportBalances");

const APPLY = process.argv.includes("--apply");

// [sheet name, product name in software (null = same as sheet), stock qty, damage qty, unit price]
// Variant rows: { variant: "size" } puts the stock qty on that variant.
const SHEET = [
  ["40 Pcs Attor Combo", null, 0, 0, 0],
  ["10 Pcs Attor Combo", null, 2407, 0, 200],
  ["5 Pcs Attor Combo", null, 2, 0, 95],
  ["Kaabas Kiswah 400ML", null, 35, 45, 220],
  ["Kaabas Kiswah 50ML", null, 2556, 242, 40],
  ["Light With Power Bank (12k mAh)", null, 8, 99, 800],
  ["Light With Power Bank (20k mAh)", null, 364, 114, 750],
  ["Light With Power Bank (60k mAh)", "Light 30000 mah", 135, 68, 670],
  ["Mini Light", null, 67, 0, 550],
  ["Mini Grinder", null, 0, 7, 450],
  ["Food Grinder (1300 Wat)", null, 1, 3, 750],
  ["Creast Grinder", null, 2, 0, 800],
  ["Grinder 2000w", null, 2, 1, 770],
  ["W28 Headphone", null, 12, 0, 355],
  ["Khimar", null, 160, 0, 600],
  ["Long Khimar", null, 2, 0, 750],
  ["Hijab", null, 39, 0, 450],
  ["Lungi", null, 7, 0, 250],
  ["DP Fan", null, 1994, 5, 1200],
  ["Cooling Mist Fan", null, 6, 16, 650],
  ["2400mah Rechargeable Fan + Light + Powerbank", null, 1, 0, 900],
  ["14″ Rechargeable Fan + Light + Powerbank", null, 20, 0, 1370],
  ["T-Shirt", null, 228, 0, 88],
  ["Ayatul Kursi", null, 4, 0, 100],
  ["Sura Yasin", null, 3, 0, 100],
  ["4 Kull", null, 4, 0, 100],
  ["Hoodie", null, 1716, 10, 430],
  ["Swiching Meching", null, 0, 29, 660],
  ["Room Heater (2000 Wat)", null, 311, 60, 1350],
  ["PTC Room Heater", null, 6, 4, 2300],
  ["Mini Room Heater", null, 24, 1, 1250],
  ["Elecrtic Cattle", null, 0, 6, 750],
  ["Mini Cattle", null, 14, 1, 400],
  ["Shawl Male", null, 70, 0, 430],
  ["Shawl Female", null, 1, 0, 600],
  ["Smart Plug In Quran", null, 21, 0, 850],
  ["Plug In Quran", null, 101, 0, 450],
  ["Ear Cap", null, 14, 0, 60],
  ["Head Cap", "Cap", 202, 17, 46],
  ["Combol", null, 101, 0, 200],
  ["Wall Shawar", null, 63, 0, 1150],
  ["Jaynamaz", null, 15, 7, 295],
  ["Juice Jar", null, 84, 47, 150],
  ["Mehedi", null, 388, 3, 17],
  // Umbrella: 16Shik 0/25 + 24Shik 2/3, one product with size variants.
  ["Umbrella", null, 2, 28, 485, { stockVariants: { "24SHIK": 2 }, damageVariants: { "16SHIK": 25, "24SHIK": 3 } }],
  ["Solar Fan", null, 26, 9, 1350],
  ["6 pis Zepter", null, 183, 4, 440],
  ["Electronic Scale", null, 44, 0, 200],
  ["Chapati 1000gm", "Chapati 1000 gm", 20, 0, 1400],
  ["Chapati 800gm", null, 34, 0, 1300],
  ["Palla", null, 14, 0, 150],
  ["Hazar Al Aswad 50ML", "Hazar Al Aswad", 400, 0, 40],
  ["Maqame Ibrahim 50ML", "Maqame Ibrahim", 837, 3, 40],
  ["Rawza Spray 50ML", "Rawza Spray", 99, 2, 40],
  ["Aluminium Foil Tape", "Water tape", 370, 5, 130],
  ["Fry Pan", "Fry pan gift", 6, 0, 0],
  ["Digital Tajbi", "Digital Tasbi", 70, 0, 19],
  ["Watch", null, 2, 21, 77],
  ["Turbo Fan (T-2)", "Turbo Fan", 61, 18, 300, { stockVariants: { "T-2": 61 }, damageVariants: { "T-2": 18 } }],
  ["SunGlass", "Sunglass", 92, 3, 57],
  ["Silver Body Light", null, 110, 78, 910],
  ["Body M.Gan", null, 0, 1, 700],
  ["Flaks", "Led Water Pot Gift", 6, 0, 0],
  ["Lunch Box", "Lunch Box Gift", 6, 0, 0],
  ["Goru Mansger Achar 400gm.", "Goru Mangser Achar", 46, 66, 470],
  ["Ilish Achar 400gm.", "Ilish Achar", 128, 19, 520],
  ["Goru Mansger Achar 200gm.", "Goru Achar 200 gm", 5, 0, 260],
  ["Ilish Achar 200gm.", "Ilish Achar 200 gm", 38, 0, 280],
  ["Khejur Achar 400gm.", "Khejurer Achar", 854, 25, 250],
  ["Khejur Achar 200gm.", "Khejur Achar 200 gm", 34, 0, 140],
  ["Roshun Achar 400gm.", "Rosun Achar", 580, 0, 280],
  ["G.Light", null, 3, 0, 0],
  ["Umrah Box", null, 0, 76, 290],
  ["Medicin Box", null, 9, 0, 350],
  ["Camping Light", "Campaign Light", 30, 0, 500],
  ["Herican Light", null, 2, 0, 375],
  ["Expandable Metal Leaf Rake", null, 296, 8, 500],
  // In software, not on the sheet → 0 (user's choice).
  ["(not on sheet)", "Crest Grinder", 0, 0, 0],
  ["(not on sheet)", "Hazar Al Aswad 400 ml", 0, 0, 0],
  ["(not on sheet)", "Maqam Ibrahim 400 ml", 0, 0, 0],
  ["(not on sheet)", "Rawza Spray 400 ml", 0, 0, 0],
  ["(not on sheet)", "test", 0, 0, 0],
  ["(not on sheet)", "Miko cooker", 0, 0, 0],
];

const key = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
const parseVariants = (value) => {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
// Set each listed size to its count (unlisted sizes → 0); new sizes are added.
const setVariantQuantities = (variants, counts) => {
  const next = parseVariants(variants).map((variant) => ({
    ...variant,
    quantity: Number(counts[variant.size] ?? 0),
  }));
  for (const [size, quantity] of Object.entries(counts)) {
    if (!next.some((variant) => variant.size === size)) {
      next.push({ size, color: "", quantity, purchase_price: 0, sale_price: 0 });
    }
  }
  return next;
};
const sameVariants = (a, b) =>
  JSON.stringify(parseVariants(a).map((v) => [v.size, v.color || "", Number(v.quantity)])) ===
  JSON.stringify(parseVariants(b).map((v) => [v.size, v.color || "", Number(v.quantity)]));

const logRevaluation = (stockType, row, price) =>
  db.stockMovement.create({
    sourceType: "PriceRevaluation",
    sourceId: row.Id,
    operation: "REVALUATION",
    stockType,
    stockRowId: row.Id,
    productId: row.productId,
    name: row.name,
    direction: "NONE",
    unit: "Pcs",
    date: businessDate(),
    quantityChange: 0,
    balanceBefore: Number(row.quantity || 0),
    balanceAfter: Number(row.quantity || 0),
    averageCostAfter: price,
  });

const main = async () => {
  await db.sequelize.authenticate();
  console.log("DB:", process.env.DB_NAME);
  if (!/kafela/.test(process.env.DB_NAME || "")) throw new Error("Not the kafela database");

  const products = await db.product.findAll({ attributes: ["Id", "name"], raw: true });
  const productByKey = new Map(products.map((p) => [key(p.name), p]));

  const report = [];
  const touchedProductIds = [];
  for (const [sheetName, softwareName, stockQty, damageQty, sheetPrice, opts = {}] of SHEET) {
    const name = softwareName || sheetName;
    const line = { sheet: sheetName, product: name, stock: [], damage: [] };
    report.push(line);

    let product = productByKey.get(key(name));
    if (!product) {
      line.stock.push("NEW product");
      if (APPLY) {
        product = (await ProductService.insertIntoDB({ name })).toJSON();
        productByKey.set(key(name), product);
      }
    }

    // ---- Stock Product ----
    let inventory = product?.Id
      ? await db.inventoryMaster.findOne({ where: { productId: product.Id } })
      : null;
    const price = sheetPrice > 0 ? sheetPrice : Number(inventory?.purchase_price || 0);

    if (!inventory) {
      line.stock.push(`create qty ${stockQty} @${price}`);
      if (APPLY) {
        inventory = await createWithStockLog(db.inventoryMaster, "ProductStock", {
          name: product.name,
          productId: product.Id,
          quantity: stockQty,
          variants: [],
          purchase_price: price,
          averageCost: price,
          sale_price: 0,
        });
        await InventoryMasterService.updatePriceFromDB(inventory.Id, { purchase_price: price });
      }
    } else {
      const payload = {};
      if (opts.stockVariants) {
        const variants = setVariantQuantities(inventory.variants, opts.stockVariants);
        if (!sameVariants(variants, inventory.variants)) payload.variants = variants;
      }
      if (Number(inventory.quantity) !== stockQty) payload.quantity = stockQty;
      if (Object.keys(payload).length) {
        line.stock.push(`qty ${inventory.quantity} → ${stockQty}${payload.variants ? " (variant)" : ""}`);
        if (APPLY) await updateWithStockLog(db.inventoryMaster, "ProductStock", { Id: inventory.Id }, payload);
      }
      const currentAverage = Number(inventory.averageCost ?? inventory.purchase_price);
      if (Number(inventory.purchase_price) !== price || currentAverage !== price) {
        line.stock.push(`price ${inventory.purchase_price} → ${price}`);
        if (APPLY) await InventoryMasterService.updatePriceFromDB(inventory.Id, { purchase_price: price });
      }
    }
    if (product?.Id) touchedProductIds.push(product.Id);

    // ---- Damage Stock ----
    const damage = product?.Id
      ? await db.damageStock.findOne({ where: { productId: product.Id } })
      : null;
    const damageTotal = Math.round(damageQty * price);
    if (!damage) {
      if (damageQty > 0) {
        line.damage.push(`create qty ${damageQty} @${price}`);
        if (APPLY) {
          const row = await createWithStockLog(db.damageStock, "DamageStock", {
            name: product.name,
            productId: product.Id,
            quantity: damageQty,
            variants: opts.damageVariants ? setVariantQuantities([], opts.damageVariants) : [],
            purchase_price: damageTotal,
            averageCost: price,
            sale_price: 0,
          });
          await logRevaluation("DamageStock", row, price);
        }
      }
    } else {
      const payload = {};
      if (opts.damageVariants) {
        const variants = setVariantQuantities(damage.variants, opts.damageVariants);
        if (!sameVariants(variants, damage.variants)) payload.variants = variants;
      }
      if (Number(damage.quantity) !== damageQty) payload.quantity = damageQty;
      if (Object.keys(payload).length) {
        line.damage.push(`qty ${damage.quantity} → ${damageQty}${payload.variants ? " (variant)" : ""}`);
      }
      const priceChanged = Number(damage.averageCost) !== price || Number(damage.purchase_price) !== damageTotal;
      if (priceChanged) {
        if (Number(damage.averageCost) !== price) line.damage.push(`price ${Number(damage.averageCost)} → ${price}`);
        payload.averageCost = price;
        payload.purchase_price = damageTotal;
      }
      if (APPLY && Object.keys(payload).length) {
        await updateWithStockLog(db.damageStock, "DamageStock", { Id: damage.Id }, payload);
        if (priceChanged) await logRevaluation("DamageStock", { ...damage.toJSON(), quantity: damageQty }, price);
      }
    }
  }

  if (APPLY) {
    for (const productId of touchedProductIds) {
      await InventoryMasterService.acceptStockMismatchFromDB(productId, null);
    }
  }

  console.table(
    report
      .filter((r) => r.stock.length || r.damage.length)
      .map((r) => ({ sheet: r.sheet, product: r.product, stock: r.stock.join("; ") || "-", damage: r.damage.join("; ") || "-" })),
  );
  console.log(`${report.length} rows, ${report.filter((r) => r.stock.length || r.damage.length).length} with changes`);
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
    process.exit();
  });

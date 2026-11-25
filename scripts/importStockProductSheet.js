// One-time import of "Stock Product.xlsx" (holygift, 2026-10-05): for each
// row make sure the Product exists, then set its Stock Product (InventoryMaster)
// quantity and unit purchase price to the sheet's values.
//
// - Missing Product → created via ProductService (same unique-name rule as the form).
// - Missing Stock Product row → created through the stock-logged create path.
// - Quantity is SET (physical count), not added; decimals are rounded (integer column).
// - Price goes through updatePriceFromDB (REVALUATION movement + average reset).
// - Finally "Keep Current" stores current − expected so the reconciler keeps it.
//
// Dry run by default; pass --apply to write.
// Run: node scripts/importStockProductSheet.js "<path to xlsx>" [--apply]
const XLSX = require("xlsx");
const db = require("../models");
const ProductService = require("../app/modules/product/product.service");
const InventoryMasterService = require("../app/modules/inventoryMaster/inventoryMaster.service");
const { createWithStockLog, updateWithStockLog } = require("../shared/directStockEdit");
const { recomputeAverageCosts } = require("../shared/averageCostRunner");

const APPLY = process.argv.includes("--apply");
const FILE = process.argv.slice(2).find((arg) => !arg.startsWith("--"));

const cleanName = (value) => String(value || "").replace(/\s+/g, " ").trim();
const matchKey = (value) =>
  cleanName(value)
    .normalize("NFC")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .toLowerCase();

const main = async () => {
  if (!FILE) throw new Error("Pass the xlsx path");
  await db.sequelize.authenticate();

  const sheet = XLSX.readFile(FILE);
  const rows = XLSX.utils
    .sheet_to_json(sheet.Sheets[sheet.SheetNames[0]], { header: 1, defval: null })
    .slice(1)
    .filter((row) => cleanName(row[0]));

  const products = await db.product.findAll({ attributes: ["Id", "name"], raw: true });
  const productByKey = new Map(products.map((p) => [matchKey(p.name), p]));

  const report = [];
  for (const [rawName, rawQty, rawPrice] of rows) {
    const name = cleanName(rawName);
    const quantity = Math.max(0, Math.round(Number(rawQty) || 0));
    const price = Math.max(0, Math.round(Number(rawPrice) || 0));
    const line = { name, quantity, price, actions: [] };
    report.push(line);

    let product = productByKey.get(matchKey(name));
    if (!product) {
      line.actions.push("create product");
      if (APPLY) {
        product = (await ProductService.insertIntoDB({ name })).toJSON();
        productByKey.set(matchKey(name), product);
      }
    }

    let inventory = product
      ? await db.inventoryMaster.findOne({ where: { productId: product.Id } })
      : null;

    const isNewStock = !inventory;
    if (isNewStock) {
      line.actions.push(`create stock qty ${quantity}`);
      if (APPLY) {
        inventory = await createWithStockLog(db.inventoryMaster, "ProductStock", {
          name: product.name,
          productId: product.Id,
          quantity,
          variants: [],
          purchase_price: price,
          averageCost: price,
          sale_price: 0,
        });
      }
    } else if (Number(inventory.quantity) !== quantity) {
      line.actions.push(`qty ${inventory.quantity} → ${quantity}`);
      if (APPLY) {
        await updateWithStockLog(db.inventoryMaster, "ProductStock", { Id: inventory.Id }, { quantity });
      }
    }

    // Revalue new rows too, so the average engine starts from the sheet price.
    const currentPrice = isNewStock ? null : Number(inventory.purchase_price);
    const currentAverage = isNewStock ? null : Number(inventory.averageCost ?? inventory.purchase_price);
    if (isNewStock || currentPrice !== price || currentAverage !== price) {
      if (!isNewStock) line.actions.push(`price ${currentPrice} → ${price}`);
      if (APPLY) await InventoryMasterService.updatePriceFromDB(inventory.Id, { purchase_price: price });
    }

    if (APPLY) {
      const audit = await InventoryMasterService.acceptStockMismatchFromDB(product.Id, null);
      line.keepCurrent = `${audit?.currentQuantity}/${audit?.expectedQuantity}`;
    }
  }

  console.table(report.map((r) => ({ name: r.name, qty: r.quantity, price: r.price, actions: r.actions.join("; ") || "-", keep: r.keepCurrent || "" })));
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

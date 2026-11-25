// One-time repair: `returnProduct.service.js` stamped the sales-return FORM
// TOTAL (unit price × quantity) onto InventoryCostLayers.unitCost as if it
// were already per-unit (it called resolveUnitPrice with mode: "unit" when
// the return form actually sends line totals, same shape as
// receivedProduct's totals). Every layer with sourceType "ReturnProduct" is
// affected — for a single-item return the stored unitCost equals
// originalQty × the real per-unit price; for a variant return, the split
// across variant lines is inconsistent too, so per-layer division isn't
// reliable there.
//
// Ground truth instead: the originating StockMovement row (linked via
// sourceMovementId) recorded `unitCostConsumed` = the exact same buggy
// "total treated as unit" value, and `quantityChange` = the TRUE total
// quantity of the whole return event. unitCostConsumed / quantityChange is
// therefore the real per-unit price for that whole event, and applies
// uniformly to every layer sharing that sourceMovementId — regardless of
// how the (buggy) code split it across variant lines.
//
// The code bug itself is fixed in returnProduct.service.js (mode: "total")
// and shared/fifoCostLayers.js's returnToStock (per-variant division). This
// script only repairs data already written before those fixes.
//
// Dry run:  node scripts/fixReturnProductLayerUnitCost.js
// Apply:    node scripts/fixReturnProductLayerUnitCost.js --apply
const db = require("../models");

const shouldApply = process.argv.includes("--apply");
const round4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

const main = async () => {
  await db.sequelize.authenticate();

  const layers = await db.inventoryCostLayer.findAll({
    where: { sourceType: "ReturnProduct" },
    order: [["productId", "ASC"], ["Id", "ASC"]],
  });
  console.log(`Found ${layers.length} ReturnProduct layers.`);

  const movementIds = [
    ...new Set(layers.map((l) => l.sourceMovementId).filter(Boolean)),
  ];
  const movements = await db.stockMovement.findAll({
    where: { Id: movementIds },
    raw: true,
  });
  const movementById = new Map(movements.map((m) => [Number(m.Id), m]));

  const productIds = [...new Set(layers.map((l) => Number(l.productId)))];
  const products = await db.product.findAll({
    where: { Id: productIds },
    attributes: ["Id", "name"],
    raw: true,
  });
  const nameById = new Map(products.map((p) => [Number(p.Id), p.name]));

  let toFix = 0;
  let skippedNoMovement = 0;
  for (const layer of layers) {
    const movement = movementById.get(Number(layer.sourceMovementId));
    if (!movement) {
      skippedNoMovement += 1;
      continue;
    }
    const totalQty = Number(movement.quantityChange) || 0;
    if (totalQty <= 0) {
      skippedNoMovement += 1;
      continue;
    }
    const correctedUnitCost = round4(Number(movement.unitCostConsumed) / totalQty);
    const currentUnitCost = round4(Number(layer.unitCost) || 0);
    if (currentUnitCost === correctedUnitCost) continue;

    toFix += 1;
    const name = nameById.get(Number(layer.productId)) || `product ${layer.productId}`;
    console.log(
      `  [Id ${layer.Id}] ${name} — qty ${layer.originalQty}, movement ${movement.Id} (total qty ${totalQty}): ${currentUnitCost} -> ${correctedUnitCost}`,
    );
    if (shouldApply) {
      await layer.update({ unitCost: correctedUnitCost });
    }
  }

  console.log(
    `\n${shouldApply ? "Applied" : "Would fix"} ${toFix} layer(s). Skipped ${skippedNoMovement} layer(s) with no resolvable movement.`,
  );
  if (!shouldApply) {
    console.log("Dry run — nothing changed. Re-run with --apply.");
  }
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.sequelize.close();
  });

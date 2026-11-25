const db = require("../models");
const { Op } = require("sequelize");
const n = (v) => Number(v || 0);
const round2 = (v) => Math.round(Number(v) * 100) / 100;

const main = async () => {
  await db.sequelize.authenticate();

  const layers = await db.inventoryCostLayer.findAll({
    where: { sourceType: "ReturnProduct" },
    order: [["Id", "ASC"]],
    raw: true,
  });

  const byMovement = new Map();
  layers.forEach((l) => {
    const key = l.sourceMovementId || `none-${l.Id}`;
    if (!byMovement.has(key)) byMovement.set(key, []);
    byMovement.get(key).push(l);
  });

  console.log(`Total ReturnProduct layers: ${layers.length}, grouped into ${byMovement.size} movements`);

  const suspects = [];
  const noMovementGroups = [];

  for (const [key, group] of byMovement.entries()) {
    const movementId = group[0].sourceMovementId;
    if (!movementId) { noMovementGroups.push(group); continue; }
    const movement = await db.stockMovement.findOne({ where: { Id: movementId }, raw: true, paranoid: false });
    if (!movement) { noMovementGroups.push(group); continue; }

    const qty = n(movement.quantityChange);
    if (qty <= 0) continue;
    const dividedCost = round2(n(movement.unitCostConsumed) / qty);
    const undividedCost = n(movement.unitCostConsumed);

    const layerCosts = group.map((l) => n(l.unitCost));
    const allMatchUndivided = layerCosts.every((c) => Math.abs(c - undividedCost) < 0.01);
    const allMatchDivided = layerCosts.every((c) => Math.abs(c - dividedCost) < 0.01);

    // Suspect: multiple layers (variant split) all carrying the SAME undivided
    // value instead of the divided per-unit value, OR a single layer whose
    // value is a suspiciously large multiple.
    if (qty > 1 && allMatchUndivided && !allMatchDivided) {
      suspects.push({
        movementId, productId: movement.productId, name: movement.name, date: movement.date,
        qty, layerIds: group.map(l=>l.Id), unitCostConsumed: movement.unitCostConsumed,
        unitSalePrice: movement.unitSalePrice, correctUnitCost: dividedCost,
        correctUnitSale: round2(n(movement.unitSalePrice)/qty),
      });
    }
  }

  console.log(`No-movement-linked layer groups: ${noMovementGroups.length}`);
  console.log(`Suspects (movements needing correction): ${suspects.length}`);
  require("fs").writeFileSync("/tmp/kafela_layer_suspects.json", JSON.stringify(suspects, null, 2));
  console.log("Wrote /tmp/kafela_layer_suspects.json");

  if (noMovementGroups.length) {
    require("fs").writeFileSync("/tmp/kafela_no_movement_layers.json", JSON.stringify(noMovementGroups, null, 2));
  }
};
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.sequelize.close());

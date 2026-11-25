// Re-price a Mixer from its stored recipe (e.g. one saved at ৳19 because an
// ingredient's stock was empty when it was edited and got priced at ৳0).
//
//   node scripts/repriceMixer.js 188           # dry run: current vs new price
//   node scripts/repriceMixer.js 188 --apply   # save through the Mixer service
//
// Goes through MixerService.updateOneFromDB with nothing but the actor role,
// so quantities, date, note and status stay as they are and only the
// (non-custom) purchase price is recalculated — every place the price lives
// (mixer meta, its Stock Product receipt, Stock Product) stays in step. The
// average cost engine then re-costs the open month.
require("dotenv").config();
const { Sequelize } = require("sequelize");
// Don't let loading the models run sync()/ensure* against the database.
Sequelize.prototype.sync = () => new Promise(() => {});
const db = require("../models");
const MixerService = require("../app/modules/mixer/mixer.service");
const { calculateMixerPurchasePrice } = require("../shared/mixerPurchaseCost");
const { recomputeAverageCosts } = require("../shared/averageCostRunner");

const mixerId = Number(process.argv[2]);
const apply = process.argv.includes("--apply");

(async () => {
  if (!mixerId) throw new Error("Usage: node scripts/repriceMixer.js <mixerId> [--apply]");
  const mixer = await db.mixer.findOne({ where: { Id: mixerId }, raw: true });
  if (!mixer) throw new Error(`Mixer ${mixerId} not found`);
  const meta = JSON.parse(String(mixer.note || "").split("__MIXER_META__=")[1] || "{}");
  if (meta.purchase_price_custom) {
    throw new Error(`Mixer ${mixerId} has a custom (hand-typed) price — edit it in the Mixer form instead.`);
  }
  const receipt = await db.receivedProduct.findOne({
    where: { batchId: `mixer-${mixerId}` },
    attributes: ["Id", "name", "quantity", "purchase_price"],
    raw: true,
  });
  const newPrice = await calculateMixerPurchasePrice({
    mixItems: meta.mixItems || [],
    packagingItems: meta.packagingItems || [],
    combo: mixer.combo,
    unitWage: mixer.unitWage,
    othersCost: mixer.othersCost,
    manufacturerId: meta.manufacturerId ?? mixer.manufacturerId,
  });
  console.log(`Mixer #${mixerId} ${mixer.name} — ${mixer.combo} pcs`);
  console.log(`  current price: ৳${meta.purchase_price} (receipt #${receipt?.Id}: ৳${receipt?.purchase_price})`);
  console.log(`  new price:     ৳${newPrice}`);
  if (!apply) {
    console.log("DRY RUN — nothing written. Re-run with --apply to save.");
    process.exit(0);
  }

  await MixerService.updateOneFromDB(mixerId, { actorRole: "superAdmin" });
  const after = await db.receivedProduct.findOne({
    where: { batchId: `mixer-${mixerId}` },
    attributes: ["purchase_price"],
    raw: true,
  });
  console.log(`Saved. Receipt price now ৳${after?.purchase_price}. Re-costing the open month…`);
  console.log(await recomputeAverageCosts());
  process.exit(0);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

const crypto = require("crypto");
const auth = require("../../middlewares/auth");
const ApiError = require("../../../error/ApiError");
const ShopSyncController = require("./shopSync.controller");
const router = require("express").Router();

// The Khilgaon Mart backend calls these server-to-server with the shared
// SHOP_SYNC_KEY instead of a user login.
const shopKey = (req, res, next) => {
  const expected = Buffer.from(String(process.env.SHOP_SYNC_KEY || ""));
  const given = Buffer.from(String(req.get("x-shop-sync-key") || ""));
  if (
    !expected.length ||
    expected.length !== given.length ||
    !crypto.timingSafeEqual(expected, given)
  ) {
    return next(new ApiError(401, "Invalid shop sync key"));
  }
  return next();
};

router.post("/products", shopKey, ShopSyncController.receiveProducts);
router.post("/orders", shopKey, ShopSyncController.receiveOrders);
router.post("/stock", shopKey, ShopSyncController.getStockSnapshot);
router.get("/orders", auth(), ShopSyncController.getAllFromDB);
router.post("/orders/:id/retry", auth(), ShopSyncController.retry);

const ShopSyncRoutes = router;
module.exports = ShopSyncRoutes;

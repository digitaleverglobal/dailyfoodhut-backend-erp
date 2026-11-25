const catchAsync = require("../../../shared/catchAsync");
const sendResponse = require("../../../shared/sendResponse");
const pick = require("../../../shared/pick");
const ShopSyncService = require("./shopSync.service");

const receiveProducts = catchAsync(async (req, res) => {
  const result = await ShopSyncService.upsertProducts(req.body?.products);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Shop products synced",
    data: result,
  });
});

const getStockSnapshot = catchAsync(async (req, res) => {
  const result = await ShopSyncService.getStockSnapshot(req.body || {});
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "ERP stock fetched",
    data: result,
  });
});

const receiveOrders = catchAsync(async (req, res) => {
  const result = await ShopSyncService.receiveOrders(req.body?.orders);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Shop orders received",
    data: result,
  });
});

const getAllFromDB = catchAsync(async (req, res) => {
  const filters = pick(req.query, [
    "searchTerm",
    "event",
    "syncStatus",
    "startDate",
    "endDate",
  ]);
  const options = pick(req.query, ["limit", "page"]);
  const result = await ShopSyncService.getAllFromDB(filters, options);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Shop orders fetched",
    meta: result.meta,
    data: result.data,
  });
});

const retry = catchAsync(async (req, res) => {
  const result = await ShopSyncService.retry(req.params.id);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: result.syncMessage || "Shop order synced",
    data: result,
  });
});

module.exports = {
  getStockSnapshot,
  receiveProducts,
  receiveOrders,
  getAllFromDB,
  retry,
};

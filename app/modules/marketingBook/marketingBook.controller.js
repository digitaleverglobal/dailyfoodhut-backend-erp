const catchAsync = require("../../../shared/catchAsync");
const sendResponse = require("../../../shared/sendResponse");
const pick = require("../../../shared/pick");
const { MarketingBookFilterAbleFileds } = require("./marketingBook.constants");
const MarketingBookService = require("./marketingBook.service");

const insertIntoDB = catchAsync(async (req, res) => {
  const result = await MarketingBookService.insertIntoDB(req.body);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "MarketingBook data created!!",
    data: result,
  });
});

const getAllFromDB = catchAsync(async (req, res) => {
  const filters = pick(req.query, MarketingBookFilterAbleFileds);
  const options = pick(req.query, ["limit", "page", "sortBy", "sortOrder"]);

  const result = await MarketingBookService.getAllFromDB(filters, options);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "MarketingBook data fetched!!",
    meta: result.meta,
    data: result.data,
  });
});

const getDataById = catchAsync(async (req, res) => {
  const result = await MarketingBookService.getDataById(req.params.id);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "MarketingBook data fetched!!",
    data: result,
  });
});

const updateOneFromDB = catchAsync(async (req, res) => {
  const { id } = req.params;
  const result = await MarketingBookService.updateOneFromDB(id, req.body);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "MarketingBook update successfully!!",
    data: result,
  });
});

const deleteIdFromDB = catchAsync(async (req, res) => {
  const result = await MarketingBookService.deleteIdFromDB(req.params.id);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "MarketingBook delete successfully!!",
    data: result,
  });
});

const getAllFromDBWithoutQuery = catchAsync(async (req, res) => {
  const result = await MarketingBookService.getAllFromDBWithoutQuery();
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "MarketingBook data fetch!!",
    data: result,
  });
});

const getPlatforms = catchAsync(async (req, res) => {
  const result = await MarketingBookService.getPlatforms();
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Marketing platforms fetched!!",
    data: result,
  });
});

const createPlatform = catchAsync(async (req, res) => {
  const result = await MarketingBookService.createPlatform(req.body);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Marketing platform created!!",
    data: result,
  });
});

const deletePlatform = catchAsync(async (req, res) => {
  const result = await MarketingBookService.deletePlatform(req.params.id);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Marketing platform deleted!!",
    data: result,
  });
});

const MarketingBookController = {
  getPlatforms,
  createPlatform,
  deletePlatform,
  getAllFromDB,
  insertIntoDB,
  getDataById,
  updateOneFromDB,
  deleteIdFromDB,
  getAllFromDBWithoutQuery,
};

module.exports = MarketingBookController;

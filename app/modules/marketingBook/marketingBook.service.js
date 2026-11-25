const { Op, where } = require("sequelize"); // Ensure Op is imported
const paginationHelpers = require("../../../helpers/paginationHelper");
const db = require("../../../models");
const MarketingBook = db.marketingBook;
const MarketingPlatform = db.marketingPlatform;
const ApiError = require("../../../error/ApiError");

const insertIntoDB = async (data) => {
  const result = await MarketingBook.create(data);
  return result;
};

const getAllFromDB = async (filters, options) => {
  const { page, limit, skip } = paginationHelpers.calculatePagination(options);

  console.log(filters);

  const { searchTerm, platform, dollarSupplierId, ...filterData } = filters;

  const andConditions = [];

  // ✅ Search (ILIKE on searchable fields)
  // if (searchTerm && searchTerm.trim()) {
  //   andConditions.push({
  //     [Op.or]: MarketingBookSearchableFields.map((field) => ({
  //       [field]: { [Op.iLike]: `%${searchTerm.trim()}%` },
  //     })),
  //   });
  // }

  // // ✅ Exact filters (e.g. name)
  // if (Object.keys(otherFilters).length) {
  //   andConditions.push(
  //     ...Object.entries(otherFilters).map(([key, value]) => ({
  //       [key]: { [Op.eq]: value },
  //     }))
  //   );
  // }

  // Match `title` starting from the search term
  if (searchTerm) {
    andConditions.push({
      name: { [Op.like]: `${searchTerm}%` },
    });
  }

  // Platform drill-down on the DM Expense list; "Unassigned" = not set yet.
  if (platform) {
    andConditions.push(
      platform === "Unassigned"
        ? { [Op.or]: [{ platform: null }, { platform: "" }] }
        : { platform },
    );
  }

  // Dollar Supplier filter: ad accounts that bought dollars from them.
  if (Number(dollarSupplierId) > 0) {
    const rows = await db.marketingExpense.findAll({
      attributes: ["bookId"],
      where: { dollarSupplierId: Number(dollarSupplierId) },
      group: ["bookId"],
      raw: true,
    });
    andConditions.push({ Id: { [Op.in]: rows.map((row) => row.bookId) } });
  }

  if (Object.keys(filterData).length > 0) {
    andConditions.push({
      [Op.and]: Object.entries(filterData).map(([key, value]) => ({
        [key]: { [Op.eq]: value },
      })),
    });
  }

  // ✅ Exclude soft deleted records
  andConditions.push({
    deletedAt: { [Op.is]: null }, // Only include records with deletedAt as null (not deleted)
  });

  const whereConditions = andConditions.length
    ? { [Op.and]: andConditions }
    : {};

  const result = await MarketingBook.findAll({
    where: whereConditions,
    offset: skip,
    paranoid: true,
    limit,
    order:
      options.sortBy && options.sortOrder
        ? [[options.sortBy, options.sortOrder.toUpperCase()]]
        : [["createdAt", "DESC"]],
  });

  const count = await MarketingBook.count({ where: whereConditions });

  return {
    meta: { count, page, limit },
    data: result,
  };
};

const getDataById = async (id) => {
  const result = await MarketingBook.findOne({
    where: {
      Id: id,
    },
  });

  return result;
};

const deleteIdFromDB = async (id) => {
  const result = await MarketingBook.destroy({
    where: {
      Id: id,
    },
  });

  return result;
};

const updateOneFromDB = async (id, payload) => {
  const { name, note, status, platform } = payload;

  console.log("marketing book", payload);
  const data = {
    name,
    note: status === "Approved" ? null : note,
    status: status ? status : "Pending",
  };
  if (platform !== undefined) data.platform = platform || null;
  const result = await MarketingBook.update(data, {
    where: {
      Id: id,
    },
  });

  return result;
};

const getAllFromDBWithoutQuery = async () => {
  const result = await MarketingBook.findAll({
    paranoid: true,
    order: [["createdAt", "DESC"]],
  });

  return result;
};

const getPlatforms = async () =>
  MarketingPlatform.findAll({ order: [["Id", "ASC"]] });

const createPlatform = async ({ name } = {}) => {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new ApiError(400, "Platform name is required");
  if (cleanName.length > 32)
    throw new ApiError(400, "Platform name must be 32 characters or less");
  if (cleanName.toLowerCase() === "unassigned")
    throw new ApiError(400, "This name is reserved");

  const platforms = await MarketingPlatform.findAll({ raw: true });
  if (platforms.some((p) => p.name.toLowerCase() === cleanName.toLowerCase()))
    throw new ApiError(400, `${cleanName} already exists`);

  return MarketingPlatform.create({ name: cleanName });
};

// Only an empty platform can be removed — its name lives on ad accounts.
const deletePlatform = async (id) => {
  const platform = await MarketingPlatform.findByPk(id);
  if (!platform) throw new ApiError(404, "Platform not found");

  const accounts = await MarketingBook.count({
    where: { platform: platform.name },
  });
  if (accounts > 0)
    throw new ApiError(
      400,
      `${platform.name} has ${accounts} ad account(s). Move or delete them first.`,
    );

  await platform.destroy();
  return platform;
};

const MarketingBookService = {
  getPlatforms,
  createPlatform,
  deletePlatform,
  getAllFromDB,
  insertIntoDB,
  deleteIdFromDB,
  updateOneFromDB,
  getDataById,
  getAllFromDBWithoutQuery,
};

module.exports = MarketingBookService;

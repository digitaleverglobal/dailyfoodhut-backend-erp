// app/modules/overview/overview.service.js

const { Op } = require("sequelize");
const db = require("../../../models");
const ApiError = require("../../../error/ApiError");

const MarketingExpense = db.marketingExpense;
const MarketingBook = db.marketingBook;

// ✅ helper: safe number
const n = (v) => Number(v || 0);

// ✅ helper: date range where builder
const buildDateWhere = (from, to) => {
  if (!from && !to) return {};

  // যদি একটাই পাঠায়, error দিবো (optional)
  if (!from || !to) {
    throw new ApiError(400, "from এবং to দুইটাই দিতে হবে (YYYY-MM-DD)");
  }

  // server timezone based date boundary
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);

  const end = new Date(to);
  end.setHours(23, 59, 59, 999);

  return {
    date: { [Op.between]: [start, end] },
  };
};

const sumField = async (Model, field, where = {}) => {
  if (!Model) return 0;
  const total = await Model.sum(field, { where });
  return n(total);
};

const platformKey = (value) => (value ? String(value) : "Unassigned");

const getOverviewSummaryFromDB = async (filters) => {
  const { from, to, platform, dollarSupplierId } = filters;
  // Dollar Supplier filter: only the entries bought from that supplier.
  const dateWhere = {
    ...buildDateWhere(from, to),
    ...(Number(dollarSupplierId) > 0
      ? { dollarSupplierId: Number(dollarSupplierId) }
      : {}),
  };

  // Every ad account (incl. deleted, so totals match the unfiltered cards)
  // with its platform — used to group entries and to filter by platform.
  const books = await MarketingBook.findAll({
    attributes: ["Id", "platform", "deletedAt"],
    paranoid: false,
    raw: true,
  });
  const platformByBook = {};
  const accountCount = {};
  books.forEach((book) => {
    const key = platformKey(book.platform);
    platformByBook[book.Id] = key;
    if (!book.deletedAt) accountCount[key] = (accountCount[key] || 0) + 1;
  });

  // Platform drill-down: only entries of that platform's ad accounts.
  const platformWhere = platform
    ? {
        bookId: {
          [Op.in]: books
            .filter((book) => platformKey(book.platform) === platform)
            .map((book) => book.Id),
        },
      }
    : {};

  // ✅ Parallel queries (fast)
  const [totalCashInAmount, totalCashOutAmount, bookRows] = await Promise.all([
    // Cash In/Out (same table, different status)
    sumField(MarketingExpense, "amount", {
      ...dateWhere,
      ...platformWhere,
      paymentStatus: "CashIn",
    }),
    sumField(MarketingExpense, "amount", {
      ...dateWhere,
      ...platformWhere,
      paymentStatus: "CashOut",
    }),
    // Per-account totals, rolled up into the platform rows below
    MarketingExpense.findAll({
      attributes: [
        "bookId",
        "paymentStatus",
        [db.sequelize.fn("SUM", db.sequelize.col("amount")), "total"],
      ],
      where: dateWhere,
      group: ["bookId", "paymentStatus"],
      raw: true,
    }),
  ]);

  const byPlatform = {};
  const ensure = (key) => {
    if (!byPlatform[key]) {
      byPlatform[key] = {
        cashIn: 0,
        cashOut: 0,
        netBalance: 0,
        accounts: accountCount[key] || 0,
      };
    }
    return byPlatform[key];
  };
  Object.keys(accountCount).forEach(ensure);
  bookRows.forEach((row) => {
    const entry = ensure(platformByBook[row.bookId] || "Unassigned");
    if (row.paymentStatus === "CashIn") entry.cashIn += n(row.total);
    if (row.paymentStatus === "CashOut") entry.cashOut += n(row.total);
    entry.netBalance = entry.cashIn - entry.cashOut;
  });

  return {
    // filters echo (optional)
    from: from || null,
    to: to || null,

    // Cash
    totalCashInAmount,
    totalCashOutAmount,
    byPlatform,
  };
};

const marketingExpenseOverview = {
  getOverviewSummaryFromDB,
};

module.exports = marketingExpenseOverview;

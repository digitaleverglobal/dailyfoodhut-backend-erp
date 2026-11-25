const { Op, fn, col, where } = require("sequelize");
const paginationHelpers = require("../../../helpers/paginationHelper");
const db = require("../../../models");
const ApiError = require("../../../error/ApiError");
const parseVariants = require("../../../shared/parseVariants");
const { hasVariantRows } = require("../../../shared/variantQuantity");
const {
  productHasConfiguredVariations,
} = require("../../../shared/inventoryVariantGuard");
const { businessDate } = require("../../../shared/stockReportBalances");
const InTransitProductService = require("../inTransitProduct/inTransitProduct.service");
const ReturnProductService = require("../returnProduct/returnProduct.service");

const ProductService = require("../product/product.service");
const {
  getInventoryDisplayQuantity,
} = require("../../../shared/variantQuantity");

const ShopOrder = db.shopOrder;
const ShopProductLink = db.shopProductLink;
const Product = db.product;
const Variation = db.variation;
const InventoryMaster = db.inventoryMaster;

const EVENTS = ["intransit", "return"];
const SYNC_STATUSES = ["synced", "no_stock", "skipped", "failed"];

const toNumber = (value) => {
  const number = Number(value || 0);
  return Number.isFinite(number) ? number : 0;
};

const normalize = (value) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const parseJsonArray = (value) => {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const parseList = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    try {
      return parseList(JSON.parse(value));
    } catch {
      return value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    }
  }
  return [];
};

// Each order and event is handled one at a time, so the shop's instant push
// and its periodic catch-up cannot move the same stock twice.
const locks = new Map();
const withLock = async (key, task) => {
  const previous = locks.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  locks.set(key, current);
  try {
    return await current;
  } finally {
    if (locks.get(key) === current) locks.delete(key);
  }
};

const findCatalogProduct = (name) =>
  Product.findOne({
    where: where(fn("LOWER", fn("TRIM", col("name"))), normalize(name)),
    order: [["Id", "ASC"]],
  });

const nonVariantStockExists = async (productId) => {
  const rows = await InventoryMaster.findAll({
    where: { productId },
    attributes: ["quantity", "variants"],
  });
  return rows.some(
    (row) => !hasVariantRows(row.variants) && toNumber(row.quantity) > 0,
  );
};

const linkProduct = async (shopProductId, erpProductId) => {
  if (!shopProductId) return;
  const [link] = await ShopProductLink.findOrCreate({
    where: { shopProductId },
    defaults: { erpProductId },
  });
  if (Number(link.erpProductId) !== Number(erpProductId)) {
    await link.update({ erpProductId });
  }
};

// The linked ERP product, renamed (with every name reference) when the shop
// renamed it.
const findLinkedProduct = async (shopProductId, productName) => {
  if (!shopProductId) return null;
  const link = await ShopProductLink.findOne({ where: { shopProductId } });
  const product = link && (await Product.findByPk(link.erpProductId));
  if (!product) return null;
  if (productName && normalize(product.name) !== normalize(productName)) {
    const clash = await findCatalogProduct(productName);
    if (!clash || Number(clash.Id) === Number(product.Id)) {
      await ProductService.updateOneFromDB(product.Id, {
        name: productName,
        sku: product.sku,
      });
      await product.reload();
    }
  }
  return product;
};

// Creates the product when missing and adds any new variant values to its
// size list. Variants are never added to a product that already holds plain
// (non-variant) stock: ERP stock movements would start failing for it.
const upsertCatalogProduct = async ({ shopId, name, variants = [] }) => {
  const productName = String(name || "").trim();
  if (!productName) return { product: null, action: "ignored" };
  const values = [...new Set(parseList(variants))];
  const shopProductId = Number(shopId) || null;

  let product =
    (await findLinkedProduct(shopProductId, productName)) ||
    (await findCatalogProduct(productName));
  if (!product) {
    product = await db.sequelize.transaction(async (transaction) => {
      const created = await Product.create(
        { name: productName, status: "Active" },
        { transaction },
      );
      if (values.length) {
        await Variation.create(
          { productId: created.Id, size: values },
          { transaction },
        );
      }
      return created;
    });
    await linkProduct(shopProductId, product.Id);
    return { product, action: "created" };
  }
  await linkProduct(shopProductId, product.Id);
  return addVariantValues(product, values);
};

const addVariantValues = async (product, values) => {
  if (!values.length) return { product, action: "unchanged" };

  const variations = await Variation.findAll({
    where: { productId: product.Id },
    order: [["Id", "ASC"]],
  });
  const sizeRow = variations.find((row) => parseList(row.size).length);
  if (sizeRow) {
    const current = parseList(sizeRow.size);
    const known = new Set(current.map(normalize));
    const missing = values.filter((value) => !known.has(normalize(value)));
    if (!missing.length) return { product, action: "unchanged" };
    await sizeRow.update({ size: [...current, ...missing] });
    return { product, action: "updated" };
  }

  if (await nonVariantStockExists(product.Id)) {
    return { product, action: "unchanged" };
  }
  await Variation.create({ productId: product.Id, size: values });
  return { product, action: "updated" };
};

const upsertProducts = async (products = []) => {
  const summary = { created: 0, updated: 0, unchanged: 0, failed: [] };
  for (const item of Array.isArray(products) ? products : []) {
    try {
      const { action } = await upsertCatalogProduct(item);
      if (summary[action] !== undefined) summary[action] += 1;
    } catch (error) {
      summary.failed.push({ name: item?.name, message: error.message });
    }
  }
  return summary;
};

const variantMatches = (variant, value) => {
  const wanted = normalize(value);
  if (!wanted) return false;
  const size = normalize(variant?.size);
  const color = normalize(variant?.color);
  return (
    size === wanted ||
    [size, color].filter(Boolean).join(" / ") === wanted ||
    (!size && color === wanted)
  );
};

// Maps shop order lines to ERP stock lines. Any line that cannot be taken
// from stock is reported as a problem and nothing is moved.
const resolveStockLines = async (items = []) => {
  const lines = new Map();
  const problems = [];

  for (const item of items) {
    const name = String(item?.name || "").trim();
    const qty = Math.floor(toNumber(item?.qty));
    if (!name || qty <= 0) continue;
    const label = item.variant ? `${name} (${item.variant})` : name;

    const { product } = await upsertCatalogProduct({
      shopId: item.productId,
      name,
      variants: item.variantValue ? [item.variantValue] : [],
    });
    const inventory = await InventoryMaster.findOne({
      where: { productId: product.Id },
      order: [["Id", "ASC"]],
    });
    if (!inventory) {
      problems.push(`${label}: ERP-তে stock নেই`);
      continue;
    }

    const usesVariants =
      hasVariantRows(inventory.variants) ||
      (await productHasConfiguredVariations(db, product.Id));

    let variant = null;
    if (usesVariants) {
      variant = parseVariants(inventory.variants).find((row) =>
        variantMatches(row, item.variantValue || item.variant),
      );
      if (!variant) {
        problems.push(`${label}: এই variant-এর stock নেই`);
        continue;
      }
    }

    const key = variant
      ? `${inventory.Id}__${variant.size}__${variant.color}`
      : String(inventory.Id);
    const line = lines.get(key) || {
      inventoryId: Number(inventory.Id),
      name: inventory.name,
      label,
      variant,
      available: toNumber(variant ? variant.quantity : inventory.quantity),
      unitCost: toNumber(inventory.purchase_price),
      quantity: 0,
      saleTotal: 0,
    };
    line.quantity += qty;
    line.saleTotal += qty * toNumber(item.price);
    lines.set(key, line);
  }

  const stockLines = [];
  for (const line of lines.values()) {
    if (line.quantity > line.available) {
      problems.push(
        `${line.label}: stock ${line.available}, দরকার ${line.quantity}`,
      );
      continue;
    }
    stockLines.push({
      inventoryId: line.inventoryId,
      name: line.name,
      quantity: line.quantity,
      variants: line.variant
        ? [
            {
              size: line.variant.size,
              color: line.variant.color,
              quantity: line.quantity,
            },
          ]
        : [],
      saleTotal: Math.round(line.saleTotal),
      purchaseTotal: Math.round(line.unitCost * line.quantity),
    });
  }

  return { stockLines, problems };
};

const toMovementItems = (stockLines) =>
  stockLines.map((line) => ({
    receivedId: line.inventoryId,
    quantity: line.quantity,
    variants: line.variants,
    sale_price: line.saleTotal,
    purchase_price: line.purchaseTotal,
  }));

const movementNote = (record) =>
  `Khilgaon Mart ${record.invoice || `#${record.shopOrderId}`} · ${
    record.customerName || ""
  }`.trim();

const markSynced = (record, values = {}) =>
  record.update({
    syncStatus: "synced",
    syncMessage: null,
    syncedAt: new Date(),
    ...values,
  });

const processIntransit = async (record) => {
  const batchId = `KM-${record.shopOrderId}-intransit`;
  const already = await db.inTransitProduct.count({ where: { batchId } });
  if (already) return markSynced(record, { batchId });

  const { stockLines, problems } = await resolveStockLines(
    parseJsonArray(record.items),
  );
  if (problems.length) {
    return record.update({
      syncStatus: "no_stock",
      syncMessage: problems.join("\n"),
    });
  }
  if (!stockLines.length) {
    return record.update({
      syncStatus: "skipped",
      syncMessage: "Order-এ কোনো product নেই",
    });
  }

  await InTransitProductService.insertIntoDB({
    items: toMovementItems(stockLines),
    date: businessDate(),
    status: "Approved",
    note: movementNote(record),
    batchId,
    userId: 0,
  });
  return markSynced(record, { batchId, stockItems: stockLines });
};

// A return only puts back what this order's intransit took out; an order that
// never left ERP stock has nothing to return.
const processReturn = async (record) => {
  const batchId = `KM-${record.shopOrderId}-return`;
  const already = await db.returnProduct.count({ where: { batchId } });
  if (already) return markSynced(record, { batchId });

  const intransit = await ShopOrder.findOne({
    where: {
      shopOrderId: record.shopOrderId,
      event: "intransit",
      syncStatus: "synced",
    },
  });
  const stockLines = parseJsonArray(intransit?.stockItems);
  if (!stockLines.length) {
    return record.update({
      syncStatus: "skipped",
      syncMessage:
        "এই order ERP-তে Intransit হয়নি, তাই stock-এ যোগ করা হয়নি",
    });
  }

  await ReturnProductService.insertIntoDB({
    items: toMovementItems(stockLines),
    date: businessDate(),
    status: "Approved",
    note: movementNote(record),
    batchId,
    userId: 0,
  });
  return markSynced(record, { batchId, stockItems: stockLines });
};

const processRecord = (record) =>
  withLock(`${record.shopOrderId}:${record.event}`, async () => {
    await record.reload();
    if (record.syncStatus === "synced") return record;
    await record.update({ attempts: toNumber(record.attempts) + 1 });
    try {
      return record.event === "return"
        ? await processReturn(record)
        : await processIntransit(record);
    } catch (error) {
      const stockError = error instanceof ApiError && error.statusCode < 500;
      return record.update({
        syncStatus: stockError ? "no_stock" : "failed",
        syncMessage: error.message || "Sync failed",
      });
    }
  });

const pickOrderFields = (order) => ({
  invoice: order.invoice || null,
  customerName: order.customerName || null,
  customerPhone: order.customerPhone || null,
  customerAddress: order.customerAddress || null,
  courier: order.courier || null,
  orderSource: order.orderSource || null,
  shopStatus: order.status || null,
  subtotal: toNumber(order.subtotal),
  deliveryCharge: toNumber(order.deliveryCharge),
  discount: toNumber(order.discount),
  total: toNumber(order.total),
  paid: toNumber(order.paid),
  orderDate: order.orderDate || null,
  items: Array.isArray(order.items) ? order.items : [],
});

const receiveOrder = async (payload = {}) => {
  const shopOrderId = Number(payload.order?.id);
  const event = String(payload.event || "").toLowerCase();
  if (!shopOrderId || !EVENTS.includes(event)) {
    throw new ApiError(400, "order.id and a valid event are required");
  }

  const fields = pickOrderFields(payload.order);
  let record = await ShopOrder.findOne({ where: { shopOrderId, event } });
  if (!record) {
    try {
      record = await ShopOrder.create({ shopOrderId, event, ...fields });
    } catch (error) {
      if (error.name !== "SequelizeUniqueConstraintError") throw error;
      record = await ShopOrder.findOne({ where: { shopOrderId, event } });
    }
  } else if (record.syncStatus === "synced") {
    // Stock already moved: only refresh what is shown, never the lines.
    const { items, ...display } = fields;
    await record.update(display);
    return record;
  } else {
    await record.update(fields);
  }

  return processRecord(record);
};

const receiveOrders = async (orders = []) => {
  const results = [];
  for (const payload of Array.isArray(orders) ? orders : []) {
    try {
      const record = await receiveOrder(payload);
      results.push({
        id: payload.order?.id,
        event: payload.event,
        syncStatus: record.syncStatus,
        message: record.syncMessage,
      });
    } catch (error) {
      results.push({
        id: payload.order?.id,
        event: payload.event,
        syncStatus: "failed",
        message: error.message,
      });
    }
  }
  return results;
};

const getAllFromDB = async (filters = {}, options = {}) => {
  const { page, limit, skip } = paginationHelpers.calculatePagination(options);
  const { searchTerm, event, syncStatus, startDate, endDate } = filters;

  const base = [];
  if (EVENTS.includes(event)) base.push({ event });
  if (searchTerm && String(searchTerm).trim()) {
    const term = `%${String(searchTerm).trim()}%`;
    base.push({
      [Op.or]: ["invoice", "customerName", "customerPhone"].map((field) => ({
        [field]: { [Op.like]: term },
      })),
    });
  }
  if (startDate && endDate) {
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);
    base.push({ updatedAt: { [Op.between]: [start, end] } });
  }

  const conditions = SYNC_STATUSES.includes(syncStatus)
    ? [...base, { syncStatus }]
    : base;

  const [rows, count, grouped] = await Promise.all([
    ShopOrder.findAll({
      where: { [Op.and]: conditions },
      offset: skip,
      limit,
      order: [["updatedAt", "DESC"]],
    }),
    ShopOrder.count({ where: { [Op.and]: conditions } }),
    ShopOrder.findAll({
      where: { [Op.and]: base },
      attributes: ["syncStatus", [fn("COUNT", col("Id")), "count"]],
      group: ["syncStatus"],
      raw: true,
    }),
  ]);

  const statusCounts = SYNC_STATUSES.reduce(
    (acc, status) => ({ ...acc, [status]: 0 }),
    {},
  );
  grouped.forEach((row) => {
    statusCounts[row.syncStatus] = Number(row.count) || 0;
  });

  return { meta: { count, page, limit, statusCounts }, data: rows };
};

const retry = async (id) => {
  const record = await ShopOrder.findByPk(id);
  if (!record) throw new ApiError(404, "Shop order not found");
  return processRecord(record);
};

// Current ERP stock per product (with its shop product Id when linked), and
// which of the given shop orders already left stock through Intransit.
const getStockSnapshot = async ({ orderIds = [] } = {}) => {
  const [inventories, links] = await Promise.all([
    InventoryMaster.findAll({
      attributes: ["productId", "quantity", "variants"],
      include: [{ model: Product, attributes: ["Id", "name"], required: true }],
    }),
    ShopProductLink.findAll({ raw: true }),
  ]);

  const shopIdsByErpId = new Map();
  links.forEach((link) => {
    const list = shopIdsByErpId.get(Number(link.erpProductId)) || [];
    list.push(Number(link.shopProductId));
    shopIdsByErpId.set(Number(link.erpProductId), list);
  });

  const products = new Map();
  inventories.forEach((row) => {
    const productId = Number(row.productId);
    const entry = products.get(productId) || {
      erpProductId: productId,
      shopProductIds: shopIdsByErpId.get(productId) || [],
      name: row.Product?.name || "",
      quantity: 0,
      variants: [],
    };
    entry.quantity += getInventoryDisplayQuantity(row);
    parseVariants(row.variants).forEach((variant) => {
      entry.variants.push({
        size: variant.size ?? null,
        color: variant.color ?? null,
        quantity: toNumber(variant.quantity),
      });
    });
    products.set(productId, entry);
  });

  const ids = (Array.isArray(orderIds) ? orderIds : [])
    .map(Number)
    .filter((id) => id > 0);
  const intransit = ids.length
    ? await ShopOrder.findAll({
        attributes: ["shopOrderId"],
        where: {
          shopOrderId: { [Op.in]: ids },
          event: "intransit",
          syncStatus: "synced",
        },
        raw: true,
      })
    : [];

  return {
    products: [...products.values()],
    intransitOrderIds: intransit.map((row) => Number(row.shopOrderId)),
  };
};

module.exports = {
  getStockSnapshot,
  upsertProducts,
  receiveOrders,
  getAllFromDB,
  retry,
};

const http = require("http");
const https = require("https");
const jwt = require("jsonwebtoken");
const auth = require("../../middlewares/auth");
const ApiError = require("../../../error/ApiError");
const router = require("express").Router();

// Lets ERP users manage Khilgaon Mart products: requests are forwarded as-is
// (including multipart image uploads) to the shop API, logged in as the shop
// user in SHOP_API_EMAIL / SHOP_API_PASSWORD. Must be mounted before the body
// parsers.

const READ_ONLY = [
  "category",
  "subcategory",
  "childcategory",
  "brand",
  "color",
  "attribute",
  "supplier",
];
const FORWARD_HEADERS = ["content-type", "content-length", "accept"];

const shopBase = () =>
  String(process.env.SHOP_API_URL || "").replace(/\/+$/, "");

let cachedToken = null;
let pendingLogin = null;

const tokenIsFresh = (token) => {
  const exp = Number(jwt.decode(token)?.exp || 0);
  return exp * 1000 - Date.now() > 60000;
};

const login = async () => {
  const response = await fetch(`${shopBase()}/user/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      Email: process.env.SHOP_API_EMAIL,
      Password: process.env.SHOP_API_PASSWORD,
    }),
    signal: AbortSignal.timeout(30000),
  });
  const json = await response.json().catch(() => ({}));
  const token = json?.data?.accessToken;
  if (!response.ok || !token) {
    throw new ApiError(502, json.message || "Khilgaon Mart login failed");
  }
  return token;
};

// One login shared by all requests until the token is about to expire.
const getShopToken = async () => {
  if (cachedToken && tokenIsFresh(cachedToken)) return cachedToken;
  pendingLogin ||= login().finally(() => {
    pendingLogin = null;
  });
  cachedToken = await pendingLogin;
  return cachedToken;
};

const isAllowed = (req) => {
  const resource = req.path.split("/")[1] || "";
  if (resource === "product") return true;
  return READ_ONLY.includes(resource) && req.method === "GET";
};

router.use(auth(), async (req, res, next) => {
  if (!shopBase() || !process.env.SHOP_API_EMAIL || !process.env.SHOP_API_PASSWORD) {
    return next(
      new ApiError(
        500,
        "SHOP_API_URL / SHOP_API_EMAIL / SHOP_API_PASSWORD is not set",
      ),
    );
  }
  if (!isAllowed(req)) {
    return next(new ApiError(403, "This Khilgaon Mart API is not available"));
  }

  let token;
  try {
    token = await getShopToken();
  } catch (error) {
    return next(error);
  }

  const target = new URL(`${shopBase()}${req.url}`);
  const headers = { authorization: `Bearer ${token}` };
  FORWARD_HEADERS.forEach((name) => {
    if (req.headers[name]) headers[name] = req.headers[name];
  });

  const client = target.protocol === "https:" ? https : http;
  const upstream = client.request(
    target,
    { method: req.method, headers, timeout: 120000 },
    (response) => {
      if (response.statusCode === 401) cachedToken = null;
      res.status(response.statusCode || 502);
      if (response.headers["content-type"]) {
        res.setHeader("content-type", response.headers["content-type"]);
      }
      response.pipe(res);
    },
  );
  upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
  upstream.on("error", () => {
    if (!res.headersSent) {
      next(new ApiError(502, "Khilgaon Mart API পাওয়া যাচ্ছে না"));
    }
  });
  req.pipe(upstream);
  return undefined;
});

module.exports = router;

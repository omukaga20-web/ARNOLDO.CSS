const MAX_BODY_BYTES = 4 * 1024 * 1024;

const handlers = {
  "admin/branding": () => require("../functions/admin/branding"),
  "admin/support": () => require("../functions/admin/support"),
  "admin/customers": () => require("../functions/admin/customers"),
  "admin/metrics": () => require("../functions/admin/metrics"),
  "admin/inventory": () => require("../functions/admin/inventory"),
  "admin/products": () => require("../functions/admin/products"),
  "admin/uploads": () => require("../functions/admin/uploads"),
  "admin/users": () => require("../functions/admin/users"),
  "auth/config": () => require("../functions/auth/config"),
  "auth/forgot-password": () => require("../functions/auth/forgot-password"),
  "auth/login-code": () => require("../functions/auth/login-code"),
  "auth/notification": () => require("../functions/auth/notification"),
  "auth/resend-verification": () => require("../functions/auth/resend-verification"),
  "auth/signup": () => require("../functions/auth/signup"),
  "payments/callback": () => require("../functions/payments/callback"),
  "payments/create": () => require("../functions/payments/create"),
  "payments/status": () => require("../functions/payments/status"),
  "support/chat": () => require("../functions/support/chat"),
  "support/escalate": () => require("../functions/support/chat"),
  "payments/stripe-create": () => require("../functions/payments/stripe-create"),
  "payments/stripe-webhook": () => require("../functions/payments/stripe-webhook"),
  storefront: () => require("../functions/storefront"),
};

const rawBodyRoutes = new Set(["admin/uploads", "payments/stripe-webhook"]);

function parseQuery(searchParams) {
  const query = Object.create(null);
  for (const [key, value] of searchParams) {
    if (key === "_dispatch") continue;
    if (query[key] === undefined) query[key] = value;
    else if (Array.isArray(query[key])) query[key].push(value);
    else query[key] = [query[key], value];
  }
  return query;
}

async function readBody(req) {
  const contentLength = Number(req.headers["content-length"] || 0);
  if (contentLength > MAX_BODY_BYTES) {
    const error = new Error("Request body too large.");
    error.statusCode = 413;
    throw error;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendError(res, status, message) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ error: message }));
}

module.exports = async function dispatchApiRequest(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const route = requestUrl.searchParams.get("_dispatch");
  const loadHandler = handlers[route];
  if (!loadHandler) return sendError(res, 404, "API route not found.");
  const handler = loadHandler();

  req.query = parseQuery(requestUrl.searchParams);
  req.url = `/api/${route}${requestUrl.search}`;

  try {
    const body = await readBody(req);
    if (rawBodyRoutes.has(route)) {
      req.body = body;
    } else if (body.length === 0) {
      req.body = {};
    } else {
      const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const text = body.toString("utf8");
      if (contentType === "application/json" || contentType.endsWith("+json")) {
        try {
          req.body = JSON.parse(text);
        } catch {
          return sendError(res, 400, "Invalid JSON request body.");
        }
      } else if (contentType === "application/x-www-form-urlencoded") {
        req.body = Object.fromEntries(new URLSearchParams(text));
      } else {
        req.body = undefined;
      }
    }
  } catch (error) {
    return sendError(res, error.statusCode === 413 ? 413 : 400, error.statusCode === 413 ? error.message : "Unable to read request body.");
  }

  return handler(req, res);
};

module.exports.config = { api: { bodyParser: false } };

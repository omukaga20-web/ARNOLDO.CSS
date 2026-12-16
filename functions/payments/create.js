const { and, eq, gte, sql } = require("drizzle-orm");
const { db } = require("../../lib/db");
const { paymentOrders } = require("../../lib/schema");
const { adminRequest, getSignedInUser, upsertCustomerOrder, updateCustomerOrder } = require("../../lib/customer-account");
const { isSameOrigin, sendJson } = require("../../lib/http");
const { getProductTotals, normalizeKenyanPhoneNumber } = require("../../lib/checkout");
const { getDarajaConfig, sendDarajaStkPush } = require("../../lib/daraja");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = async function createPayment(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: "Checkout must be submitted from this site." });
  }

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  } catch {
    return sendJson(res, 400, { error: "Invalid checkout request." });
  }

  const reference = body.reference;
  const phoneNumber = normalizeKenyanPhoneNumber(body.phoneNumber);
  if (!UUID_PATTERN.test(String(reference || ""))) {
    return sendJson(res, 400, { error: "Invalid checkout reference." });
  }
  if (!phoneNumber) {
    return sendJson(res, 400, { error: "Enter a valid Kenyan mobile number, such as 0712345678." });
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    return sendJson(res, 400, { error: "Your cart is empty or invalid. Refresh the cart and try again." });
  }

  let user;
  try {
    user = await getSignedInUser(req);
  } catch {
    return sendJson(res, 503, { error: "Your account could not be verified. Please try again." });
  }
  if (!user) return sendJson(res, 401, { error: "Sign in before starting checkout." });

  const [existingOrder] = await db.select().from(paymentOrders)
    .where(eq(paymentOrders.externalReference, reference)).limit(1);
  if (existingOrder) {
    if (existingOrder.provider !== "daraja") {
      return sendJson(res, 409, { error: "This checkout reference has already been used." });
    }
    if (existingOrder.status === "pending") {
      return sendJson(res, 200, {
        reference,
        status: "pending",
        message: "A Daraja payment request is already being checked. Check your phone and payment status before retrying.",
      });
    }
    return sendJson(res, 409, { error: "This checkout reference has already been used." });
  }

  try {
    getDarajaConfig();
  } catch (error) {
    return sendJson(res, 503, { error: error.message });
  }

  let catalog;
  try {
    catalog = await adminRequest("store_products?select=name,price,stock_quantity&is_active=eq.true");
  } catch {
    return sendJson(res, 503, { error: "The product catalog is temporarily unavailable. Refresh and try again." });
  }
  const totals = getProductTotals(body.items, catalog);
  if (!totals) {
    return sendJson(res, 400, { error: "Your cart contains an unavailable product, invalid quantity, or insufficient stock. Refresh the cart and try again." });
  }

  const rateLimitStart = new Date(Date.now() - 15 * 60 * 1000);
  const [recentPayments] = await db.select({ count: sql`count(*)::int` })
    .from(paymentOrders)
    .where(and(
      eq(paymentOrders.provider, "daraja"),
      eq(paymentOrders.phoneNumber, phoneNumber),
      gte(paymentOrders.createdAt, rateLimitStart),
    ));
  if (Number(recentPayments?.count || 0) >= 3) {
    return sendJson(res, 429, { error: "Too many payment requests for this number. Please try again later." });
  }

  const [createdOrder] = await db.insert(paymentOrders).values({
    provider: "daraja",
    externalReference: reference,
    phoneNumber,
    amount: totals.amount,
    items: totals.items,
    status: "pending",
  }).onConflictDoNothing({ target: paymentOrders.externalReference }).returning({
    externalReference: paymentOrders.externalReference,
  });
  if (!createdOrder) {
    return sendJson(res, 409, { error: "This checkout was already submitted. Check its status before retrying." });
  }

  try {
    await upsertCustomerOrder({ req, reference, amount: totals.amount, items: totals.items, phoneNumber, paymentMethod: "mpesa" });
  } catch {
    await db.update(paymentOrders).set({ status: "failed", updatedAt: new Date() })
      .where(eq(paymentOrders.externalReference, reference));
    return sendJson(res, 503, { error: "Your account order could not be saved. Please start checkout again." });
  }

  let result;
  try {
    result = await sendDarajaStkPush({ amount: totals.amount, phoneNumber, reference });
  } catch (error) {
    const ambiguous = Boolean(error.ambiguous);
    if (!ambiguous) {
      await db.update(paymentOrders).set({ status: "failed", updatedAt: new Date() })
        .where(eq(paymentOrders.externalReference, reference));
      try { await updateCustomerOrder(reference, "failed"); } catch { /* keep provider failure visible to the customer */ }
      return sendJson(res, error.statusCode === 400 ? 400 : 502, { error: error.message || "Safaricom could not start the M-Pesa request." });
    }

    return sendJson(res, 202, {
      reference,
      status: "pending",
      message: "Safaricom may still be processing this request. Check your phone and payment status before retrying.",
    });
  }

  await db.update(paymentOrders)
    .set({
      providerReference: result.checkoutRequestId,
      checkoutRequestId: result.checkoutRequestId,
      merchantRequestId: result.merchantRequestId,
      updatedAt: new Date(),
    })
    .where(eq(paymentOrders.externalReference, reference));

  return sendJson(res, 200, {
    reference,
    status: "pending",
    message: result.customerMessage || "M-Pesa prompt sent by Safaricom. Enter your PIN on your phone to approve the payment.",
  });
};

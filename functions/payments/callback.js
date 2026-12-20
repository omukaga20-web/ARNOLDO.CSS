const { eq, sql } = require("drizzle-orm");
const { db } = require("../../lib/db");
const { paymentOrders } = require("../../lib/schema");
const { sendJson } = require("../../lib/http");
const { queryDarajaStkPush } = require("../../lib/daraja");
const { validateDarajaCallback } = require("../../lib/daraja-callback");
const { updateCustomerOrder } = require("../../lib/customer-account");

function callbackResponse(res) {
  return sendJson(res, 200, { ResultCode: 0, ResultDesc: "Accepted" });
}

module.exports = async function darajaCallback(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }

  const callback = req.body?.Body?.stkCallback;
  const checkoutRequestId = callback?.CheckoutRequestID;
  if (typeof checkoutRequestId !== "string" || !checkoutRequestId.startsWith("ws_CO_")) {
    return callbackResponse(res);
  }

  const [order] = await db.select().from(paymentOrders)
    .where(eq(paymentOrders.checkoutRequestId, checkoutRequestId)).limit(1);
  if (!order) return sendJson(res, 503, { error: "Daraja checkout details are still being saved. Retry this callback shortly." });
  if (order.provider !== "daraja") return callbackResponse(res);

  let verified;
  try {
    verified = await queryDarajaStkPush(checkoutRequestId);
  } catch {
    return sendJson(res, 503, { error: "Daraja payment verification is temporarily unavailable. The callback can be retried." });
  }

  const outcome = validateDarajaCallback(callback, verified, order);
  if (!outcome) return sendJson(res, 503, { error: "Daraja has not yet confirmed matching payment details for this order." });

  const callbackPayload = {
    merchantRequestId: callback.MerchantRequestID || null,
    checkoutRequestId,
    resultCode: outcome.resultCode,
    resultDescription: outcome.resultDescription,
    amount: outcome.status === "completed" ? order.amount : null,
    mpesaReceipt: outcome.receipt,
    mpesaTransactionDate: outcome.transactionDate,
  };

  if (order.status !== "completed") {
    await db.update(paymentOrders)
      .set({
        status: sql`CASE WHEN ${paymentOrders.status} = 'completed' THEN 'completed' ELSE ${outcome.status} END`,
        mpesaReceipt: outcome.receipt || order.mpesaReceipt,
        callbackPayload,
        updatedAt: new Date(),
      })
      .where(eq(paymentOrders.checkoutRequestId, checkoutRequestId));
  }

  try {
    const [savedOrder] = await db.select({ status: paymentOrders.status })
      .from(paymentOrders)
      .where(eq(paymentOrders.checkoutRequestId, checkoutRequestId)).limit(1);
    await updateCustomerOrder(order.externalReference, savedOrder?.status || outcome.status, outcome.status === "completed" ? {
      receipt: outcome.receipt,
      checkoutRequestId,
      transactionDate: outcome.transactionDate,
    } : null);
  } catch {
    return sendJson(res, 503, { error: "The verified result could not be synchronized to the customer order yet." });
  }

  return callbackResponse(res);
};

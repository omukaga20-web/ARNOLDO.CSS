const { adminRequest, getSignedInUser } = require("../../lib/customer-account");
const { sendJson } = require("../../lib/http");

module.exports = async function getPaymentStatus(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return sendJson(res, 405, { error: "Method not allowed." });
  }

  const reference = String(req.query?.reference || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reference)) {
    return sendJson(res, 400, { error: "Invalid checkout reference." });
  }

  const user = await getSignedInUser(req);
  if (!user) return sendJson(res, 401, { error: "Sign in to view this payment status." });
  const [order] = await adminRequest(`customer_orders?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(user.id)}&select=reference,payment_status&limit=1`);
  if (!order) return sendJson(res, 404, { error: "Checkout not found." });

  return sendJson(res, 200, {
    reference: order.reference,
    status: order.payment_status,
  });
};

const { adminRequest, requireAdministrator } = require("../../lib/customer-account");
const { sendJson } = require("../../lib/http");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseBody(req) {
  return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
}

module.exports = async function adminInventory(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }

  try {
    const administrator = await requireAdministrator(req);
    if (!administrator) return sendJson(res, 403, { error: "Administrator access is required." });

    if (req.method === "GET") {
      const movements = await adminRequest("inventory_movements?select=id,product_id,product_name,previous_quantity,new_quantity,adjustment,reason,administrator_email,created_at&order=created_at.desc&limit=100");
      return sendJson(res, 200, { movements });
    }

    const body = parseBody(req);
    const productId = String(body.product_id || "");
    const adjustment = Number(body.adjustment);
    const reason = String(body.reason || "").trim();
    if (!UUID.test(productId)) return sendJson(res, 400, { error: "Choose a valid product." });
    if (!Number.isSafeInteger(adjustment) || adjustment === 0 || Math.abs(adjustment) > 100000) {
      return sendJson(res, 400, { error: "Enter a stock change between 1 and 100,000 units." });
    }
    if (reason.length < 1 || reason.length > 300) return sendJson(res, 400, { error: "Enter a reason up to 300 characters." });

    const result = await adminRequest("rpc/admin_adjust_inventory", {
      method: "POST",
      body: JSON.stringify({
        p_product_id: productId,
        p_delta: adjustment,
        p_reason: reason,
        p_administrator_id: administrator.id,
        p_administrator_email: administrator.email,
      }),
    });
    return sendJson(res, 200, { adjustment: result });
  } catch (error) {
    if (error instanceof SyntaxError) return sendJson(res, 400, { error: "Enter valid inventory adjustment details." });
    if (/valid stock adjustment|adjustment reason|Administrator identity|Product not found|Stock cannot be negative/.test(error.message || "")) {
      return sendJson(res, 400, { error: "The adjustment could not be applied. Check the quantity and available stock, then try again." });
    }
    return sendJson(res, 503, { error: "Inventory records are temporarily unavailable." });
  }
};

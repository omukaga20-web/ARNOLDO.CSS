const { tokenAssuranceLevel } = require("./auth-email");

const AUTH_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_PUBLISHABLE_KEY
  || process.env.SUPABASE_ANON_KEY
  || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

function getConfig() {
  if (!AUTH_URL || !ANON_KEY || !SERVICE_KEY) throw new Error("Customer account services are not configured.");
  return { url: AUTH_URL.replace(/\/$/, ""), anonKey: ANON_KEY, serviceKey: SERVICE_KEY };
}

async function getSignedInUser(req) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { url, anonKey } = getConfig();
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user?.id && user?.email ? { ...user, aal: tokenAssuranceLevel(token) } : null;
}

async function adminRequest(path, options = {}) {
  const { url, serviceKey } = getConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Customer account data could not be saved.");
  if (response.status === 204 || options.headers?.Prefer?.includes("return=minimal")) return null;
  return response.json();
}

async function isAdministratorEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) return false;
  const admins = await adminRequest(`customer_admins?email=eq.${encodeURIComponent(normalized)}&select=email&limit=1`);
  return admins.length > 0;
}

async function requireAdministrator(req) {
  const user = await getSignedInUser(req);
  if (!user || user.aal !== "aal2") return null;
  return (await isAdministratorEmail(user.email)) ? user : null;
}

async function upsertCustomerOrder({ req, reference, amount, items, phoneNumber, paymentMethod }) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return;
  const user = await getSignedInUser(req);
  if (!user) throw new Error("Your sign-in has expired. Please sign in again before checkout.");

  const encodedReference = encodeURIComponent(reference);
  const existingOrders = await adminRequest(`customer_orders?reference=eq.${encodedReference}&select=user_id,payment_status&limit=1`);
  const existingOrder = existingOrders[0];
  const orderDetails = {
    amount,
    items,
    payment_method: paymentMethod,
    phone_number: phoneNumber || null,
  };

  if (existingOrder) {
    if (existingOrder.user_id !== user.id || existingOrder.payment_status !== "pending") {
      throw new Error("This order cannot be updated for checkout.");
    }

    const updatedOrders = await adminRequest(
      `customer_orders?reference=eq.${encodedReference}&user_id=eq.${encodeURIComponent(user.id)}&payment_status=eq.pending`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(orderDetails),
      },
    );
    if (!Array.isArray(updatedOrders) || updatedOrders.length !== 1) {
      throw new Error("Your pending order could not be updated with the verified catalog details.");
    }
    return;
  }

  await adminRequest("customer_orders", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      user_id: user.id,
      reference,
      ...orderDetails,
      payment_status: "pending",
      order_status: "processing",
    }),
  });
}

async function deleteAuthUser(userId) {
  const { url, serviceKey } = getConfig();
  const response = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Customer account could not be deleted.");
}

async function updateCustomerOrder(reference, paymentStatus, audit = null) {
  if (!SERVICE_KEY) return;
  if (!["completed", "failed", "cancelled"].includes(paymentStatus)) return;

  const encodedReference = encodeURIComponent(reference);
  const currentStatusFilter = paymentStatus === "completed"
    ? "payment_status=in.(pending,failed,cancelled,completed)"
    : "payment_status=eq.pending";
  const update = { payment_status: paymentStatus };
  if (paymentStatus === "completed" && audit) {
    if (!/^[A-Z0-9]{6,16}$/i.test(String(audit.receipt || ""))
      || typeof audit.checkoutRequestId !== "string"
      || !audit.checkoutRequestId.startsWith("ws_CO_")
      || !Number.isFinite(Date.parse(audit.transactionDate))) {
      throw new Error("Verified M-Pesa audit details are invalid.");
    }
    const [existing] = await adminRequest(`customer_orders?reference=eq.${encodedReference}&select=mpesa_receipt_number,mpesa_checkout_request_id,mpesa_transaction_date,payment_verified_at&limit=1`);
    if (
      (existing?.mpesa_receipt_number && existing.mpesa_receipt_number !== audit.receipt)
      || (existing?.mpesa_checkout_request_id && existing.mpesa_checkout_request_id !== audit.checkoutRequestId)
      || (existing?.mpesa_transaction_date && Date.parse(existing.mpesa_transaction_date) !== Date.parse(audit.transactionDate))
    ) {
      throw new Error("The M-Pesa details do not match the saved order audit.");
    }
    Object.assign(update, {
      mpesa_receipt_number: existing?.mpesa_receipt_number || audit.receipt,
      mpesa_checkout_request_id: existing?.mpesa_checkout_request_id || audit.checkoutRequestId,
      mpesa_transaction_date: existing?.mpesa_transaction_date || audit.transactionDate,
      payment_verified_at: existing?.payment_verified_at || new Date().toISOString(),
    });
  }

  await adminRequest(`customer_orders?reference=eq.${encodedReference}&${currentStatusFilter}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(update),
  });

  if (paymentStatus === "failed" || paymentStatus === "cancelled") {
    await adminRequest(`customer_orders?reference=eq.${encodedReference}&payment_status=eq.${paymentStatus}&order_status=eq.processing`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ order_status: "cancelled" }),
    });
  }
}

module.exports = { adminRequest, deleteAuthUser, getSignedInUser, isAdministratorEmail, requireAdministrator, upsertCustomerOrder, updateCustomerOrder };

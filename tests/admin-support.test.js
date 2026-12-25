const test = require("node:test");
const assert = require("node:assert/strict");
process.env.SUPABASE_URL ||= "https://support-test.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY ||= "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
const adminSupport = require("../functions/admin/support");

const encodeSegment = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sessionToken = (aal = "aal2") => `${encodeSegment({ alg: "HS256", typ: "JWT" })}.${encodeSegment({ aal })}.signature`;

function responseRecorder() {
  let statusCode = 200;
  let payload;
  return {
    res: {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { statusCode = code; return this; },
      json(body) { payload = body; },
    },
    get statusCode() { return statusCode; },
    get payload() { return payload; },
  };
}

test("rejects unauthenticated support administration before reading tickets", async () => {
  const originalFetch = global.fetch;
  let fetchCount = 0;
  global.fetch = async () => { fetchCount += 1; throw new Error("unexpected database call"); };
  const recorder = responseRecorder();
  try {
    await adminSupport({ method: "GET", headers: {}, query: { resource: "tickets" } }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 403);
  assert.equal(fetchCount, 0);
});

test("rejects cross-origin support setting changes before authorization or database work", async () => {
  const originalFetch = global.fetch;
  let fetchCount = 0;
  global.fetch = async () => { fetchCount += 1; throw new Error("unexpected database call"); };
  const recorder = responseRecorder();
  try {
    await adminSupport({ method: "PATCH", headers: { host: "store.example", origin: "https://attacker.example" }, query: { resource: "settings" }, body: { whatsapp_enabled: true } }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 403);
  assert.equal(recorder.payload.error, "Request origin could not be verified.");
  assert.equal(fetchCount, 0);
});

test("allows an active manager to reply to an existing ticket", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  const ticketId = "123e4567-e89b-42d3-a456-426614174000";
  global.fetch = async (url, options) => {
    const target = String(url);
    requests.push({ target, options });
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return []; } };
    if (target.endsWith("/auth/v1/user")) {
      return { ok: true, status: 200, async json() { return { id: ticketId, email: "manager@faidi.test" }; } };
    }
    if (target.includes("admin_staff?")) {
      return { ok: true, status: 200, async json() { return [{ user_id: ticketId, role: "manager" }]; } };
    }
    if (target.includes("support_conversations?") && options.method !== "PATCH") {
      return { ok: true, status: 200, async json() { return [{ id: ticketId }]; } };
    }
    if (options.method === "POST" || options.method === "PATCH") return { ok: true, status: 204, async json() { return null; } };
    throw new Error("unexpected endpoint");
  };
  const recorder = responseRecorder();
  const req = {
    method: "PATCH",
    headers: { authorization: `Bearer ${sessionToken()}`, host: "store.example", origin: "https://store.example" },
    query: { resource: "tickets" },
    body: { action: "reply", id: ticketId, message: "Your delivery is scheduled for follow-up." },
  };
  try {
    await adminSupport(req, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 201);
  assert.deepEqual(recorder.payload, { replied: true, customerNotified: false });
  const reply = requests.find(({ target, options }) => target.includes("support_messages") && options.method === "POST");
  assert.deepEqual(JSON.parse(reply.options.body), {
    conversation_id: ticketId,
    role: "assistant",
    content: "Your delivery is scheduled for follow-up.",
    is_read: true,
  });
});

test("allows an active manager to update validated WhatsApp settings", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    const target = String(url);
    requests.push({ target, options });
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return []; } };
    if (target.endsWith("/auth/v1/user")) {
      return { ok: true, status: 200, async json() { return { id: "123e4567-e89b-42d3-a456-426614174000", email: "manager@faidi.test" }; } };
    }
    if (target.includes("admin_staff?")) {
      return { ok: true, status: 200, async json() { return [{ user_id: "123e4567-e89b-42d3-a456-426614174000", role: "manager" }]; } };
    }
    if (target.includes("support_settings?id=eq.true")) {
      if (options.method === "PATCH") return { ok: true, status: 204, async json() { return null; } };
      return { ok: true, status: 200, async json() { return [{ ai_enabled: true, greeting: "Hello", whatsapp_number: "254712345678", whatsapp_enabled: true, whatsapp_welcome_message: "How can we help?", default_contact: null, agent_status: "online" }]; } };
    }
    throw new Error("unexpected endpoint");
  };
  const recorder = responseRecorder();
  const req = {
    method: "PATCH",
    headers: { authorization: `Bearer ${sessionToken()}`, host: "store.example", origin: "https://store.example" },
    query: { resource: "settings" },
    body: { whatsapp_enabled: true, whatsapp_number: "254712345678", agent_status: "online" },
  };
  try {
    await adminSupport(req, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 200);
  assert.equal(recorder.payload.settings.whatsapp_enabled, true);
  assert.ok(requests.some(({ target, options }) => target.includes("support_settings") && options.method === "PATCH"));
});

test("hides database errors when saving support settings fails", async () => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => { logged.push(args); };
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return []; } };
    if (target.endsWith("/auth/v1/user")) {
      return { ok: true, status: 200, async json() { return { id: "123e4567-e89b-42d3-a456-426614174000", email: "manager@faidi.test" }; } };
    }
    if (target.includes("admin_staff?")) {
      return { ok: true, status: 200, async json() { return [{ user_id: "123e4567-e89b-42d3-a456-426614174000", role: "manager" }]; } };
    }
    if (target.includes("support_settings?id=eq.true") && options.method === "PATCH") {
      return { ok: false, status: 400, async json() { return { message: "new row violates check constraint" }; } };
    }
    throw new Error("unexpected endpoint");
  };
  const recorder = responseRecorder();
  try {
    await adminSupport({
      method: "PATCH",
      headers: { authorization: `Bearer ${sessionToken()}`, host: "store.example", origin: "https://store.example" },
      query: { resource: "settings" },
      body: { whatsapp_enabled: true, whatsapp_number: "254712345678", agent_status: "online" },
    }, recorder.res);
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
  }
  assert.equal(recorder.statusCode, 503);
  assert.equal(recorder.payload.error, "Support administration is temporarily unavailable.");
  assert.ok(logged.some(([label]) => label === "[admin-support] request_failed"));
});

test("allows the Super Admin to load tickets without an admin_staff record", async () => {
  const originalFetch = global.fetch;
  const adminId = "123e4567-e89b-42d3-a456-426614174000";
  global.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/auth/v1/user")) return { ok: true, status: 200, async json() { return { id: adminId, email: "omukaga20@gmail.com" }; } };
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return [{ email: "omukaga20@gmail.com" }]; } };
    if (target.includes("support_conversations?")) return { ok: true, status: 200, async json() { return [{ id: "323e4567-e89b-42d3-a456-426614174000", ticket_reference: "SUP-1", ticket_subject: "Delivery", ticket_status: "open", priority: "normal", channel: "chat", escalated: false, assigned_to: null, updated_at: new Date().toISOString() }]; } };
    if (target.includes("support_messages?")) return { ok: true, status: 200, async json() { return []; } };
    throw new Error(`unexpected endpoint: ${target}`);
  };
  const recorder = responseRecorder();
  try {
    await adminSupport({ method: "GET", headers: { authorization: `Bearer ${sessionToken()}` }, query: { resource: "tickets" } }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 200);
  assert.equal(recorder.payload.tickets.length, 1);
});

test("rejects revoked support managers", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/auth/v1/user")) return { ok: true, status: 200, async json() { return { id: "223e4567-e89b-42d3-a456-426614174000", email: "manager@faidi.test" }; } };
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return []; } };
    if (target.includes("admin_staff?")) return { ok: true, status: 200, async json() { return []; } };
    throw new Error(`unexpected endpoint: ${target}`);
  };
  const recorder = responseRecorder();
  try {
    await adminSupport({ method: "GET", headers: { authorization: `Bearer ${sessionToken()}` }, query: { resource: "tickets" } }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 403);
  assert.equal(recorder.payload.error, "Active support manager access is required.");
});

test("allows the Super Admin to grant support manager access to an existing account", async () => {
  const originalFetch = global.fetch;
  const adminId = "123e4567-e89b-42d3-a456-426614174000";
  const managerId = "223e4567-e89b-42d3-a456-426614174000";
  const requests = [];
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    requests.push({ target, options });
    if (target.endsWith("/auth/v1/user")) return { ok: true, status: 200, async json() { return { id: adminId, email: "omukaga20@gmail.com" }; } };
    if (target.includes("customer_admins?email=eq.")) return { ok: true, status: 200, async json() { return [{ email: "omukaga20@gmail.com" }]; } };
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return [{ email: "omukaga20@gmail.com", created_at: "2026-11-19T08:16:14Z" }]; } };
    if (target.includes("customer_profiles?email=eq.")) return { ok: true, status: 200, async json() { return [{ user_id: managerId, email: "manager@faidi.test" }]; } };
    if (target.includes("customer_profiles?email=in.")) return { ok: true, status: 200, async json() { return [{ user_id: adminId, email: "omukaga20@gmail.com", full_name: "Store Owner" }]; } };
    if (target.includes("customer_profiles?user_id=in.")) return { ok: true, status: 200, async json() { return [{ user_id: managerId, email: "manager@faidi.test", full_name: "Shop Manager" }]; } };
    if (target.includes("admin_staff?user_id=eq.")) return { ok: true, status: 200, async json() { return []; } };
    if (target.includes("admin_staff?on_conflict=user_id") && options.method === "POST") return { ok: true, status: 201, async json() { return null; } };
    if (target.includes("admin_staff?role=eq.manager")) return { ok: true, status: 200, async json() { return [{ user_id: managerId, role: "manager", is_active: true, created_at: "2026-12-24T09:00:00Z", updated_at: "2026-12-24T09:00:00Z" }]; } };
    throw new Error(`unexpected endpoint: ${target}`);
  };
  const recorder = responseRecorder();
  try {
    await adminSupport({ method: "PATCH", headers: { authorization: `Bearer ${sessionToken()}`, host: "store.example", origin: "https://store.example" }, query: { resource: "managers" }, body: { email: "manager@faidi.test", is_active: true } }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 200);
  assert.equal(recorder.payload.canManage, true);
  assert.equal(recorder.payload.superAdmins[0].email, "omukaga20@gmail.com");
  assert.equal(recorder.payload.managers[0].email, "manager@faidi.test");
  const upsert = requests.find(({ target, options }) => target.includes("admin_staff?on_conflict=user_id") && options.method === "POST");
  const payload = JSON.parse(upsert.options.body);
  assert.equal(payload.user_id, managerId);
  assert.equal(payload.role, "manager");
  assert.equal(payload.is_active, true);
  assert.equal(payload.created_by, adminId);
});

test("does not allow a support manager to grant support access", async () => {
  const originalFetch = global.fetch;
  const managerId = "223e4567-e89b-42d3-a456-426614174000";
  global.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/auth/v1/user")) return { ok: true, status: 200, async json() { return { id: managerId, email: "manager@faidi.test" }; } };
    if (target.includes("customer_admins?")) return { ok: true, status: 200, async json() { return []; } };
    if (target.includes("admin_staff?")) return { ok: true, status: 200, async json() { return [{ user_id: managerId, role: "manager" }]; } };
    throw new Error(`unexpected endpoint: ${target}`);
  };
  const recorder = responseRecorder();
  try {
    await adminSupport({ method: "PATCH", headers: { authorization: `Bearer ${sessionToken()}`, host: "store.example", origin: "https://store.example" }, query: { resource: "managers" }, body: { email: "other@faidi.test", is_active: true } }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 403);
  assert.match(recorder.payload.error, /Super Admin/);
});

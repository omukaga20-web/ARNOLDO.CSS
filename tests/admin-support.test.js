const test = require("node:test");
const assert = require("node:assert/strict");
process.env.SUPABASE_URL ||= "https://support-test.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY ||= "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
const adminSupport = require("../functions/admin/support");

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
    headers: { authorization: "Bearer valid-session", host: "store.example", origin: "https://store.example" },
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
    headers: { authorization: "Bearer valid-session", host: "store.example", origin: "https://store.example" },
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

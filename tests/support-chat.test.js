const test = require("node:test");
const assert = require("node:assert/strict");
process.env.SUPABASE_URL ||= "https://support-test.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY ||= "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
const supportChat = require("../functions/support/chat");

test("rejects cross-origin support chat posts before any database operation", async () => {
  let statusCode = 200;
  let payload;
  const req = {
    method: "POST",
    headers: { host: "store.example", origin: "https://attacker.example" },
    body: { message: "Please help" },
  };
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; },
  };

  await supportChat(req, res);

  assert.equal(statusCode, 403);
  assert.deepEqual(payload, { error: "Request origin could not be verified." });
  assert.equal(res.headers["Set-Cookie"], undefined);
});

test("validates ticket details before writing to Supabase", async () => {
  const originalFetch = global.fetch;
  let fetchCount = 0;
  global.fetch = async () => { fetchCount += 1; throw new Error("unexpected database call"); };
  let statusCode = 200;
  let payload;
  const req = {
    method: "POST",
    headers: { host: "STORE.EXAMPLE.", origin: "https://store.example" },
    body: { action: "create_ticket", contactName: "A", email: "invalid", subject: "Help", category: "other", message: "Please help" },
  };
  const res = {
    setHeader() {},
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; },
  };

  try {
    await supportChat(req, res);
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(statusCode, 400);
  assert.equal(payload.error, "Enter your name (2–120 characters).");
  assert.equal(fetchCount, 0);
});

test("does not expose tickets outside the originating support session", async () => {
  const originalFetch = global.fetch;
  let lookupUrl = "";
  global.fetch = async (url) => {
    lookupUrl = String(url);
    return { ok: true, status: 200, async json() { return []; } };
  };
  let statusCode = 200;
  let payload;
  const session = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const req = {
    method: "GET",
    headers: { host: "store.example", cookie: `support_session=${session}` },
    query: { ticketReference: "FS-000421" },
  };
  const res = {
    setHeader() {},
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; },
  };

  try {
    await supportChat(req, res);
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(statusCode, 404);
  assert.deepEqual(payload, { error: "Ticket not found for this support session." });
  assert.match(lookupUrl, /session_hash=eq\.[a-f0-9]{64}/);
  assert.doesNotMatch(lookupUrl, new RegExp(session));
});

test("creates tickets with server-owned scope and returns a tracking reference", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes("support_conversations")) {
      if (options.method !== "POST") return { ok: true, status: 200, async json() { return []; } };
      return { ok: true, status: 201, async json() { return [{ id: "123e4567-e89b-42d3-a456-426614174000", ticket_reference: "FS-000421", ticket_subject: "Late grocery delivery", category: "delivery", ticket_status: "open", created_at: "2026-12-23T12:00:00Z" }]; } };
    }
    return { ok: true, status: 204, async json() { return null; } };
  };
  let statusCode = 200;
  let payload;
  const req = {
    method: "POST",
    headers: { host: "store.example", origin: "https://store.example", cookie: "support_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" },
    body: { action: "create_ticket", contactName: "Amina Njeri", email: "amina@example.test", subject: "Late grocery delivery", category: "delivery", message: "My order has not arrived." },
  };
  const res = {
    setHeader() {},
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; },
  };

  try {
    await supportChat(req, res);
  } finally {
    global.fetch = originalFetch;
  }

  assert.equal(statusCode, 201);
  assert.equal(payload.ticket.ticket_reference, "FS-000421");
  const conversationWrite = requests.find(({ url, options }) => url.includes("support_conversations") && options.method === "POST");
  const conversationBody = JSON.parse(conversationWrite.options.body);
  assert.equal(conversationBody.user_id, null);
  assert.match(conversationBody.session_hash, /^[a-f0-9]{64}$/);
  assert.equal(conversationBody.channel, "web_form");
  assert.equal(conversationBody.ticket_subject, "Late grocery delivery");
  const messageWrite = requests.find(({ url }) => url.includes("support_messages"));
  assert.equal(JSON.parse(messageWrite.options.body).is_read, false);
});

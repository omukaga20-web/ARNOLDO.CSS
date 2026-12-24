const test = require("node:test");
const assert = require("node:assert/strict");
process.env.SUPABASE_URL ||= "https://support-test.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY ||= "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-key";
const limiterPath = require.resolve("../lib/auth-rate-limit");
require.cache[limiterPath] = {
  id: limiterPath,
  filename: limiterPath,
  loaded: true,
  exports: { consumeRateLimit: async () => true },
};
const { tokenAssuranceLevel } = require("../lib/auth-email");
const adminSupport = require("../functions/admin/support");
const resendVerification = require("../functions/auth/resend-verification");

const encodeSegment = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sessionToken = (aal) => `${encodeSegment({ alg: "HS256", typ: "JWT" })}.${encodeSegment({ aal })}.signature`;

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

test("reads the assurance level from a session token", () => {
  assert.equal(tokenAssuranceLevel(sessionToken("aal2")), "aal2");
  assert.equal(tokenAssuranceLevel(sessionToken("aal1")), "aal1");
  assert.equal(tokenAssuranceLevel("not-a-jwt"), "aal1");
  assert.equal(tokenAssuranceLevel(""), "aal1");
});

test("denies a support manager whose session has not completed two-step verification", async () => {
  const originalFetch = global.fetch;
  const ticketId = "123e4567-e89b-42d3-a456-426614174000";
  global.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/auth/v1/user")) {
      return { ok: true, status: 200, async json() { return { id: ticketId, email: "manager@faidi.test" }; } };
    }
    throw new Error("unexpected database call");
  };
  const recorder = responseRecorder();
  try {
    await adminSupport({
      method: "GET",
      headers: { authorization: `Bearer ${sessionToken("aal1")}` },
      query: { resource: "tickets" },
    }, recorder.res);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(recorder.statusCode, 403);
});

test("refuses to resend verification email for unauthenticated or cross-origin requests", async () => {
  const originalFetch = global.fetch;
  let fetchCount = 0;
  global.fetch = async () => { fetchCount += 1; return { ok: false, status: 401, async json() { return {}; } }; };
  try {
    const crossOrigin = responseRecorder();
    await resendVerification({ method: "POST", headers: { host: "store.example", origin: "https://attacker.example" } }, crossOrigin.res);
    assert.equal(crossOrigin.statusCode, 403);

    const anonymous = responseRecorder();
    await resendVerification({
      method: "POST",
      headers: { host: "store.example", origin: "https://store.example", authorization: `Bearer ${sessionToken("aal1")}` },
    }, anonymous.res);
    assert.equal(anonymous.statusCode, 401);
    assert.equal(fetchCount, 1);

    const wrongMethod = responseRecorder();
    await resendVerification({ method: "GET", headers: {} }, wrongMethod.res);
    assert.equal(wrongMethod.statusCode, 405);
  } finally {
    global.fetch = originalFetch;
  }
});

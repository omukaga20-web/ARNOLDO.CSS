const test = require("node:test");
const assert = require("node:assert/strict");

const savedFetch = global.fetch;
const savedEnv = Object.fromEntries([
  "RESEND_API_KEY",
  "RESEND_EMAIL_DOMAIN",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_JWT_SECRET",
  "NEXT_PUBLIC_SITE_URL",
].map((key) => [key, process.env[key]]));

const realVerification = require("../lib/login-verification");

const state = {
  passwordUser: { id: "user-1", email: "shopper@example.org" },
  passwordError: null,
  challengeCode: "04217",
  challengeError: null,
  verifyResult: { status: "ok", userId: "user-1", email: "shopper@example.org" },
  resendCooldown: 0,
  cooldownError: null,
  allowRate: true,
  emailDomainVerified: true,
  resendFail: false,
  passwordArgs: [],
  created: [],
  deleted: [],
  cooldownChecks: [],
  verifyArgs: [],
  sessionEmails: [],
  rateKeys: [],
  resendRequests: [],
  generateLinkRequests: [],
};

const verificationPath = require.resolve("../lib/login-verification");
const limiterPath = require.resolve("../lib/auth-rate-limit");
const savedVerification = require.cache[verificationPath];
const savedLimiter = require.cache[limiterPath];

require.cache[verificationPath] = {
  id: verificationPath,
  filename: verificationPath,
  loaded: true,
  exports: {
    RESEND_COOLDOWN_MS: realVerification.RESEND_COOLDOWN_MS,
    getResendCooldownSeconds: async (userId) => {
      state.cooldownChecks.push(userId);
      if (state.cooldownError) throw state.cooldownError;
      return state.resendCooldown;
    },
    createLoginChallenge: async ({ userId, email, identifier }) => {
      if (state.challengeError) throw state.challengeError;
      state.created.push({ userId, email, identifier });
      return { id: "challenge-1", code: state.challengeCode, expiresInSeconds: 600 };
    },
    createSessionTokenForEmail: async (email) => {
      state.sessionEmails.push(email);
      return { tokenHash: "hashed-login-token", type: "magiclink" };
    },
    deleteLoginChallenge: async (id) => { state.deleted.push(id); },
    maskEmail: (email) => `${email.slice(0, 1)}***@${email.split("@")[1]}`,
    normalizeIdentifier: realVerification.normalizeIdentifier,
    verifyLoginCode: async (args) => {
      state.verifyArgs.push(args);
      return state.verifyResult;
    },
    verifyPasswordCredentials: async (identifier, password) => {
      state.passwordArgs.push({ identifier, password });
      if (state.passwordError) throw state.passwordError;
      return state.passwordUser;
    },
  },
};

require.cache[limiterPath] = {
  id: limiterPath,
  filename: limiterPath,
  loaded: true,
  exports: {
    consumeRateLimit: async (key) => {
      state.rateKeys.push(key);
      return state.allowRate;
    },
  },
};

const confirmLogin = require("../functions/auth/login-code");

function resetState() {
  state.passwordUser = { id: "user-1", email: "shopper@example.org" };
  state.passwordError = null;
  state.challengeCode = "04217";
  state.challengeError = null;
  state.verifyResult = { status: "ok", userId: "user-1", email: "shopper@example.org" };
  state.resendCooldown = 0;
  state.cooldownError = null;
  state.allowRate = true;
  state.emailDomainVerified = true;
  state.resendFail = false;
  state.passwordArgs = [];
  state.created = [];
  state.deleted = [];
  state.cooldownChecks = [];
  state.verifyArgs = [];
  state.sessionEmails = [];
  state.rateKeys = [];
  state.resendRequests = [];
  state.generateLinkRequests = [];

  process.env.RESEND_API_KEY = "test-only-key";
  process.env.RESEND_EMAIL_DOMAIN = "mail.example.org";
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  process.env.NEXT_PUBLIC_SITE_URL = "https://shop.example";

  global.fetch = async (url, options = {}) => {
    const requestUrl = String(url);
    if (requestUrl.includes("/domains?")) {
      return new Response(JSON.stringify({
        data: [{ name: "mail.example.org", status: state.emailDomainVerified ? "verified" : "pending" }],
      }), { status: 200 });
    }
    if (requestUrl.endsWith("/emails")) {
      state.resendRequests.push(JSON.parse(options.body));
      if (state.resendFail) {
        return new Response(JSON.stringify({ message: "provider unavailable" }), {
          status: 500,
          headers: { "x-request-id": "req_test" },
        });
      }
      return new Response(JSON.stringify({ id: "email_test_login" }), { status: 200 });
    }
    if (requestUrl.endsWith("/auth/v1/admin/generate_link")) {
      state.generateLinkRequests.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ hashed_token: "hashed-login-token" }), { status: 200 });
    }
    throw new Error(`unexpected_fetch:${requestUrl}`);
  };
}

function createRequest(body, { method = "POST", origin = "https://shop.example", host = "shop.example" } = {}) {
  return {
    method,
    headers: { origin, host },
    socket: { remoteAddress: "127.0.0.1" },
    body,
  };
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(statusCode) { this.statusCode = statusCode; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}

async function callHandler(request) {
  const res = createResponse();
  await confirmLogin(request, res);
  return res;
}

test.after(() => {
  global.fetch = savedFetch;
  if (savedVerification) require.cache[verificationPath] = savedVerification;
  else delete require.cache[verificationPath];
  if (savedLimiter) require.cache[limiterPath] = savedLimiter;
  else delete require.cache[limiterPath];
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("generates 5-digit codes and normalizes identifiers consistently", () => {
  for (let index = 0; index < 200; index += 1) {
    assert.match(realVerification.generateLoginCode(), /^\d{5}$/);
  }
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  assert.equal(realVerification.normalizeIdentifier(" Shopper@Example.ORG "), "shopper@example.org");
  assert.equal(realVerification.normalizeIdentifier("(0712) 345-678"), "0712345678");
  assert.equal(
    realVerification.identifierHash("Shopper@Example.ORG"),
    realVerification.identifierHash("shopper@example.org")
  );
  assert.notEqual(
    realVerification.identifierHash("shopper@example.org"),
    realVerification.identifierHash("+254712345678")
  );
  assert.equal(realVerification.maskEmail("amina@example.org"), "a***@example.org");
});

test("requests a confirmation code only after valid credentials and emails the 5-digit code", async () => {
  resetState();
  const res = await callHandler(createRequest({
    action: "request",
    identifier: "Shopper@Example.org",
    password: "a-secure-password",
  }));

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.sent, true);
  assert.equal(res.body.email, "s***@example.org");
  assert.equal(res.body.expiresInSeconds, 600);
  assert.equal(res.body.resendInSeconds, 60);
  assert.deepEqual(state.cooldownChecks, ["user-1"]);
  assert.match(res.body.message, /s\*\*\*@example\.org/);
  assert.equal(res.body.message.includes("shopper@example.org"), false);
  assert.equal(JSON.stringify(res.body).includes("a-secure-password"), false);

  assert.deepEqual(state.passwordArgs, [{ identifier: "shopper@example.org", password: "a-secure-password" }]);
  assert.deepEqual(state.created, [{ userId: "user-1", email: "shopper@example.org", identifier: "shopper@example.org" }]);
  assert.equal(state.resendRequests.length, 1);
  const email = state.resendRequests[0];
  assert.deepEqual(email.to, ["shopper@example.org"]);
  assert.match(email.subject, /FAIDI STORES sign-in code/);
  assert.match(email.html, />04217</);
  assert.match(email.html, /expires in 10 minutes/);
  assert.equal(JSON.stringify(email).includes("a-secure-password"), false);
  assert.ok(state.rateKeys.some((key) => key.includes("shopper@example.org")));
});

test("refuses to send a code when the password is wrong", async () => {
  resetState();
  state.passwordUser = null;
  const res = await callHandler(createRequest({
    action: "request",
    identifier: "shopper@example.org",
    password: "wrong-password",
  }));

  assert.equal(res.statusCode, 401);
  assert.match(res.body.error, /incorrect/);
  assert.equal(state.created.length, 0);
  assert.equal(state.resendRequests.length, 0);
});

test("blocks a new code during the resend cooldown and fails closed when the check errors", async () => {
  resetState();
  state.resendCooldown = 42;
  const cooling = await callHandler(createRequest({
    action: "request",
    identifier: "shopper@example.org",
    password: "a-secure-password",
  }));
  assert.equal(cooling.statusCode, 429);
  assert.equal(cooling.body.code, "resend_cooldown");
  assert.equal(cooling.body.retryAfterSeconds, 42);
  assert.match(cooling.body.error, /Wait 42 seconds/);
  assert.equal(state.created.length, 0);
  assert.equal(state.resendRequests.length, 0);

  resetState();
  state.cooldownError = new Error("db_unavailable");
  const unavailable = await callHandler(createRequest({
    action: "request",
    identifier: "shopper@example.org",
    password: "a-secure-password",
  }));
  assert.equal(unavailable.statusCode, 503);
  assert.equal(state.created.length, 0);
  assert.equal(state.resendRequests.length, 0);
});

test("refuses accounts without an email address and cleans up when delivery fails", async () => {
  resetState();
  state.passwordUser = { id: "user-2", email: "" };
  const noEmail = await callHandler(createRequest({
    action: "request",
    identifier: "+254712345678",
    password: "a-secure-password",
  }));
  assert.equal(noEmail.statusCode, 400);
  assert.match(noEmail.body.error, /no email address/);
  assert.equal(state.created.length, 0);

  resetState();
  state.resendFail = true;
  const undeliverable = await callHandler(createRequest({
    action: "request",
    identifier: "shopper@example.org",
    password: "a-secure-password",
  }));
  assert.equal(undeliverable.statusCode, 503);
  assert.match(undeliverable.body.error, /couldn’t send your confirmation code/);
  assert.equal(undeliverable.body.sent, undefined);
  assert.deepEqual(state.deleted, ["challenge-1"]);
});

test("validates the 5-digit code and returns a one-time session token only when correct", async () => {
  resetState();
  const invalidFormat = await callHandler(createRequest({
    action: "verify",
    identifier: "shopper@example.org",
    code: "12ab",
  }));
  assert.equal(invalidFormat.statusCode, 400);
  assert.equal(state.verifyArgs.length, 0);

  resetState();
  const verified = await callHandler(createRequest({
    action: "verify",
    identifier: "Shopper@Example.org",
    code: "04217",
  }));
  assert.equal(verified.statusCode, 200);
  assert.deepEqual(verified.body, { verified: true, tokenHash: "hashed-login-token", type: "magiclink" });
  assert.deepEqual(state.verifyArgs, [{ identifier: "shopper@example.org", code: "04217" }]);
  assert.deepEqual(state.sessionEmails, ["shopper@example.org"]);
  assert.equal(JSON.stringify(verified.body).includes("shopper@example.org"), false);
});

test("reports wrong, expired, and locked codes without issuing a session", async () => {
  resetState();
  state.verifyResult = { status: "invalid", attemptsLeft: 4 };
  const wrong = await callHandler(createRequest({ action: "verify", identifier: "shopper@example.org", code: "11111" }));
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.body.code, "invalid");
  assert.equal(wrong.body.attemptsLeft, 4);
  assert.match(wrong.body.error, /4 tries remaining/);

  state.verifyResult = { status: "invalid", attemptsLeft: 1 };
  const lastTry = await callHandler(createRequest({ action: "verify", identifier: "shopper@example.org", code: "11111" }));
  assert.match(lastTry.body.error, /1 try remaining/);

  state.verifyResult = { status: "expired" };
  const expired = await callHandler(createRequest({ action: "verify", identifier: "shopper@example.org", code: "11111" }));
  assert.equal(expired.statusCode, 410);
  assert.equal(expired.body.code, "expired");

  state.verifyResult = { status: "locked" };
  const locked = await callHandler(createRequest({ action: "verify", identifier: "shopper@example.org", code: "11111" }));
  assert.equal(locked.statusCode, 429);
  assert.equal(locked.body.code, "locked");
  assert.equal(state.sessionEmails.length, 0);
  assert.equal(state.generateLinkRequests.length, 0);
});

test("enforces same-origin, method, and throttle rules", async () => {
  resetState();
  const crossOrigin = await callHandler(createRequest(
    { action: "request", identifier: "shopper@example.org", password: "a-secure-password" },
    { origin: "https://evil.example" }
  ));
  assert.equal(crossOrigin.statusCode, 403);
  assert.equal(state.passwordArgs.length, 0);

  const wrongMethod = await callHandler(createRequest({}, { method: "GET" }));
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(wrongMethod.headers.allow, "POST");

  resetState();
  state.allowRate = false;
  const throttled = await callHandler(createRequest({
    action: "request",
    identifier: "shopper@example.org",
    password: "a-secure-password",
  }));
  assert.equal(throttled.statusCode, 429);
  assert.equal(state.passwordArgs.length, 0);

  resetState();
  const missingPassword = await callHandler(createRequest({ action: "request", identifier: "shopper@example.org" }));
  assert.equal(missingPassword.statusCode, 400);
});

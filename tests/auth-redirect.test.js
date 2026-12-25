const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveAuthRedirect } = require("../lib/auth-redirect");

const ENV_KEYS = ["NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL", "NEXT_PUBLIC_SITE_URL", "SITE_URL"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function requestFor(origin) {
  return { headers: { origin, host: new URL(origin).host } };
}

test("allows the callback path on the requesting origin", () => {
  const redirectTo = "https://shop.example/auth/callback?next=%2Faccount";
  assert.equal(
    resolveAuthRedirect(requestFor("https://shop.example"), redirectTo, "/account"),
    redirectTo,
  );
});

test("rejects a callback redirect whose next target does not match", () => {
  assert.equal(
    resolveAuthRedirect(
      requestFor("https://shop.example"),
      "https://shop.example/auth/callback?next=%2Fadmin",
      "/account",
    ),
    null,
  );
});

test("rejects recovery redirects that point at a path other than the callback route", () => {
  const req = requestFor("https://shop.example");
  assert.equal(
    resolveAuthRedirect(req, "https://shop.example/reset-password?next=%2Freset-password", "/reset-password"),
    null,
  );
  assert.equal(
    resolveAuthRedirect(req, "https://shop.example/account?next=%2Freset-password", "/reset-password"),
    null,
  );
});

test("rejects external origins, embedded credentials and fragments", () => {
  const req = requestFor("https://shop.example");
  assert.equal(
    resolveAuthRedirect(req, "https://attacker.example/auth/callback?next=%2Faccount", "/account"),
    null,
  );
  assert.equal(
    resolveAuthRedirect(req, "https://user:pass@shop.example/auth/callback?next=%2Faccount", "/account"),
    null,
  );
  assert.equal(
    resolveAuthRedirect(req, "https://shop.example/auth/callback?next=%2Faccount#fragment", "/account"),
    null,
  );
  assert.equal(resolveAuthRedirect(req, "not a url", "/account"), null);
  assert.equal(resolveAuthRedirect(req, null, "/account"), null);
});

test("pairs the configured redirect proxy origin with its own pathname", () => {
  process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL = "https://v0.app/chat/api/supabase/redirect/abc123";
  const req = requestFor("https://shop.example");
  const allowed = "https://v0.app/chat/api/supabase/redirect/abc123?next=%2Freset-password";
  try {
    assert.equal(resolveAuthRedirect(req, allowed, "/reset-password"), allowed);
    assert.equal(resolveAuthRedirect(req, allowed, "/account"), null);
    assert.equal(
      resolveAuthRedirect(req, "https://v0.app/chat/api/supabase/redirect/other?next=%2Freset-password", "/reset-password"),
      null,
    );
    assert.equal(resolveAuthRedirect(req, "https://v0.app/auth/callback?next=%2Freset-password", "/reset-password"), null);
    assert.equal(resolveAuthRedirect(req, "https://shop.example/chat/api/supabase/redirect/abc123?next=%2Freset-password", "/reset-password"), null);
  } finally {
    restoreEnv();
  }
});

test("forgot-password rejects a non-callback redirect path before calling providers", async () => {
  const limiterPath = require.resolve("../lib/auth-rate-limit");
  const savedLimiter = require.cache[limiterPath];
  require.cache[limiterPath] = {
    id: limiterPath,
    filename: limiterPath,
    loaded: true,
    exports: { consumeRateLimit: async () => true },
  };
  const requestPasswordReset = require("../functions/auth/forgot-password");
  let providerCalls = 0;
  const savedFetch = global.fetch;
  global.fetch = async () => {
    providerCalls += 1;
    throw new Error("unexpected_provider_call");
  };
  try {
    let statusCode = 200;
    const res = {
      headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
      status(code) { statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    await requestPasswordReset({
      method: "POST",
      headers: { origin: "https://shop.example", host: "shop.example" },
      socket: { remoteAddress: "127.0.0.1" },
      body: {
        email: "person@example.org",
        redirectTo: "https://shop.example/anything?next=%2Freset-password",
      },
    }, res);
    assert.equal(statusCode, 400);
    assert.equal(providerCalls, 0);
  } finally {
    global.fetch = savedFetch;
    if (savedLimiter) require.cache[limiterPath] = savedLimiter;
    else delete require.cache[limiterPath];
    restoreEnv();
  }
});

test("client safeNextPath stays on the same origin for every redirect shape", async () => {
  const { safeNextPath } = await import("../js/auth-redirect.js");
  const origin = "https://shop.example";
  assert.equal(safeNextPath("/account", "/account", origin), "/account");
  assert.equal(safeNextPath("/account?tab=orders#security", "/account", origin), "/account?tab=orders#security");
  assert.equal(safeNextPath("//evil.example", "/account", origin), "/account");
  assert.equal(safeNextPath("/\\evil.example", "/account", origin), "/account");
  assert.equal(safeNextPath("/\t/evil.example", "/account", origin), "/account");
  assert.equal(safeNextPath("https://evil.example", "/account", origin), "/account");
  assert.equal(safeNextPath("javascript:alert(1)", "/account", origin), "/account");
  assert.equal(safeNextPath(null, "/account", origin), "/account");
  assert.equal(safeNextPath("/verify-email?next=%2Faccount", "/account", origin), "/verify-email?next=%2Faccount");
});

test.after(() => {
  restoreEnv();
});

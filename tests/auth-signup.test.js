const test = require("node:test");
const assert = require("node:assert/strict");
const savedFetch = global.fetch;
const savedEnv = Object.fromEntries([
  "RESEND_API_KEY",
  "RESEND_EMAIL_DOMAIN",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SITE_URL",
].map((key) => [key, process.env[key]]));
const limiterPath = require.resolve("../lib/auth-rate-limit");
const signupPath = require.resolve("../functions/auth/signup");
const savedLimiter = require.cache[limiterPath];
require.cache[limiterPath] = {
  id: limiterPath,
  filename: limiterPath,
  loaded: true,
  exports: { consumeRateLimit: async () => true },
};
const createAccountWithEmailConfirmation = require("../functions/auth/signup");

function createRequest(body, { origin = "https://shop.example", host = "shop.example" } = {}) {
  return {
    method: "POST",
    headers: { origin, host },
    socket: { remoteAddress: "127.0.0.1" },
    body,
  };
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("creates a confirmation link and delivers it through Resend without exposing the password", async () => {
  process.env.RESEND_API_KEY = "test-only-key";
  process.env.RESEND_EMAIL_DOMAIN = "mail.example.org";
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  process.env.NEXT_PUBLIC_SITE_URL = "https://shop.example";

  const requests = [];
  global.fetch = async (url, options = {}) => {
    const request = { url: String(url), options };
    requests.push(request);
    if (request.url.endsWith("/auth/v1/admin/generate_link")) {
      return new Response(JSON.stringify({
        action_link: "https://supabase.example/auth/v1/verify?token=signup-token&type=signup",
      }), { status: 200 });
    }
    if (request.url.includes("/domains?")) {
      return new Response(JSON.stringify({ data: [{ name: "mail.example.org", status: "verified" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "email_test_signup" }), { status: 200 });
  };

  try {
    const req = createRequest({
      email: "Shopper@Example.org",
      password: "a-secure-password",
      fullName: "Amina Wanjiku",
      phone: "+254 712 345 678",
      terms: true,
      redirectTo: "https://shop.example/auth/callback?next=%2Faccount",
    });
    const res = createResponse();
    await createAccountWithEmailConfirmation(req, res);

    assert.equal(res.statusCode, 202);
    assert.match(res.body.message, /receive a confirmation email/);
    assert.match(res.body.message, /sign in or reset your password/);
    const signupRequest = requests.find((request) => request.url.endsWith("/auth/v1/admin/generate_link"));
    const resendRequest = requests.find((request) => request.url.endsWith("/emails"));
    assert.ok(signupRequest);
    assert.ok(resendRequest);
    const signupBody = JSON.parse(signupRequest.options.body);
    assert.equal(signupBody.type, "signup");
    assert.equal(signupBody.email, "shopper@example.org");
    assert.equal(signupBody.password, "a-secure-password");
    assert.equal(signupBody.redirect_to, "https://shop.example/auth/callback?next=%2Faccount");
    assert.deepEqual(signupBody.data, {
      full_name: "Amina Wanjiku",
      phone_number: "+254712345678",
    });
    const resendBody = JSON.parse(resendRequest.options.body);
    assert.deepEqual(resendBody.to, ["shopper@example.org"]);
    assert.match(resendBody.subject, /Confirm your FAIDI STORES account/);
    assert.match(resendBody.html, /signup-token/);
    assert.equal(JSON.stringify(resendBody).includes("a-secure-password"), false);
  } finally {
    global.fetch = savedFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("rejects non-Kenyan phone formats and email addresses before calling providers", async () => {
  let called = false;
  global.fetch = async () => {
    called = true;
    throw new Error("unexpected_provider_call");
  };

  try {
    for (const phone of ["shopper@example.org", "1234567890", "+254 212 345 678"]) {
      const res = createResponse();
      await createAccountWithEmailConfirmation(createRequest({
        email: "shopper@example.org",
        password: "a-secure-password",
        fullName: "Amina Wanjiku",
        phone,
        terms: true,
        redirectTo: "https://shop.example/auth/callback?next=%2Faccount",
      }), res);
      assert.equal(res.statusCode, 400);
      assert.match(res.body.error, /valid Kenyan phone number/);
    }
    assert.equal(called, false);
  } finally {
    global.fetch = savedFetch;
  }
});

test("requires terms acceptance before calling providers", async () => {
  let called = false;
  global.fetch = async () => {
    called = true;
    throw new Error("unexpected_provider_call");
  };

  try {
    const res = createResponse();
    await createAccountWithEmailConfirmation(createRequest({
      email: "shopper@example.org",
      password: "a-secure-password",
      fullName: "Amina Wanjiku",
      phone: "+254 712 345 678",
      terms: false,
      redirectTo: "https://shop.example/auth/callback?next=%2Faccount",
    }), res);
    assert.equal(res.statusCode, 400);
    assert.equal(called, false);
  } finally {
    global.fetch = savedFetch;
  }
});

test("keeps duplicate-email responses generic and points customers to recovery", async () => {
  process.env.RESEND_API_KEY = "test-only-key";
  process.env.RESEND_EMAIL_DOMAIN = "mail.example.org";
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  process.env.NEXT_PUBLIC_SITE_URL = "https://shop.example";

  const requests = [];
  global.fetch = async (url) => {
    const target = String(url);
    requests.push(target);
    if (target.includes("/domains?")) {
      return new Response(JSON.stringify({ data: [{ name: "mail.example.org", status: "verified" }] }), { status: 200 });
    }
    if (target.endsWith("/auth/v1/admin/generate_link")) {
      return new Response(JSON.stringify({ code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" }), { status: 422 });
    }
    throw new Error("unexpected_provider_call");
  };

  try {
    const res = createResponse();
    await createAccountWithEmailConfirmation(createRequest({
      email: "shopper@example.org",
      password: "a-secure-password",
      fullName: "Amina Wanjiku",
      phone: "+254 712 345 678",
      terms: true,
      redirectTo: "https://shop.example/auth/callback?next=%2Faccount",
    }), res);
    assert.equal(res.statusCode, 202);
    assert.match(res.body.message, /If this address can be registered/);
    assert.match(res.body.message, /sign in or reset your password/);
    assert.equal(requests.some((target) => target.endsWith("/emails")), false);
  } finally {
    global.fetch = savedFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("rejects an external confirmation redirect before calling providers", async () => {
  let called = false;
  global.fetch = async () => {
    called = true;
    throw new Error("unexpected_provider_call");
  };

  try {
    const res = createResponse();
    await createAccountWithEmailConfirmation(createRequest({
      email: "shopper@example.org",
      password: "a-secure-password",
      fullName: "Amina Wanjiku",
      phone: "+254 712 345 678",
      terms: true,
      redirectTo: "https://attacker.example/auth/callback?next=%2Faccount",
    }), res);
    assert.equal(res.statusCode, 400);
    assert.equal(called, false);
  } finally {
    global.fetch = savedFetch;
  }
});

test.after(() => {
  delete require.cache[signupPath];
  if (savedLimiter) require.cache[limiterPath] = savedLimiter;
  else delete require.cache[limiterPath];
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

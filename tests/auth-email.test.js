const test = require("node:test");
const assert = require("node:assert/strict");
const { createRecoveryLink, renderEmail, sendResendEmail } = require("../lib/auth-email");

const savedFetch = global.fetch;
const savedApiKey = process.env.RESEND_API_KEY;
const savedDomain = process.env.RESEND_EMAIL_DOMAIN;

test("renders recovery email with escaped dynamic URLs and support contact", () => {
  const email = renderEmail("recovery", {
    origin: "https://shop.example",
    actionUrl: 'https://auth.example/reset?token="unsafe"&type=recovery',
    supportEmail: "help@example.org",
  });

  assert.match(email.subject, /Reset your FAIDI STORES password/);
  assert.match(email.html, /&quot;unsafe&quot;/);
  assert.match(email.html, /help@example\.org/);
  assert.match(email.html, /expires shortly and can only be used once/);
});

test("sends Supabase recovery redirects in the REST API format", async () => {
  const savedSupabaseUrl = process.env.SUPABASE_URL;
  const savedServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  let capturedRequest;
  global.fetch = async (url, options = {}) => {
    capturedRequest = { url: String(url), options };
    return new Response(JSON.stringify({
      action_link: "https://supabase.example/auth/v1/verify?token=reset-token&type=recovery",
    }), { status: 200 });
  };

  try {
    const redirectTo = "https://shop.example/auth/callback?next=%2Freset-password";
    const actionLink = await createRecoveryLink("person@example.org", redirectTo);
    assert.match(actionLink, /reset-token/);
    assert.equal(capturedRequest.url, "https://supabase.example/auth/v1/admin/generate_link");
    assert.equal(capturedRequest.options.headers.Authorization, "Bearer test-service-key");
    assert.deepEqual(JSON.parse(capturedRequest.options.body), {
      type: "recovery",
      email: "person@example.org",
      redirect_to: redirectTo,
    });
  } finally {
    global.fetch = savedFetch;
    if (savedSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = savedSupabaseUrl;
    if (savedServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = savedServiceKey;
  }
});

test("keeps the machine-readable Supabase error code when a numeric status is also returned", async () => {
  const savedSupabaseUrl = process.env.SUPABASE_URL;
  const savedServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  global.fetch = async () => new Response(JSON.stringify({
    code: 422,
    error_code: "email_exists",
    msg: "A user with this email address has already been registered",
  }), { status: 422 });

  try {
    await assert.rejects(
      () => createRecoveryLink("person@example.org", "https://shop.example/auth/callback?next=%2Freset-password"),
      (error) => error.message === "supabase_recovery_link_failed" && error.providerCode === "email_exists",
    );
  } finally {
    global.fetch = savedFetch;
    if (savedSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = savedSupabaseUrl;
    if (savedServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = savedServiceKey;
  }
});

test("sends only when Resend confirms the configured domain is verified", async () => {
  process.env.RESEND_API_KEY = "test-only-key";
  process.env.RESEND_EMAIL_DOMAIN = "mail.example.org";
  const requests = [];
  global.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).includes("/domains?")) {
      return new Response(JSON.stringify({ data: [{ name: "mail.example.org", status: "verified" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "email_test_123" }), { status: 200 });
  };

  try {
    const result = await sendResendEmail({ to: "person@example.org", subject: "Test", html: "<p>Test</p>" });
    assert.deepEqual(result, { id: "email_test_123" });
    assert.equal(requests.length, 2);
    assert.equal(requests[1].url, "https://api.resend.com/emails");
    assert.equal(requests[1].options.headers.Authorization, "Bearer test-only-key");
    assert.deepEqual(JSON.parse(requests[1].options.body).to, ["person@example.org"]);
    assert.equal(JSON.stringify(requests[1].options.body).includes("test-only-key"), false);
  } finally {
    global.fetch = savedFetch;
    if (savedApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = savedApiKey;
    if (savedDomain === undefined) delete process.env.RESEND_EMAIL_DOMAIN;
    else process.env.RESEND_EMAIL_DOMAIN = savedDomain;
  }
});

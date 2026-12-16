const test = require("node:test");
const assert = require("node:assert/strict");
const { renderEmail, sendResendEmail } = require("../lib/auth-email");

const savedFetch = global.fetch;
const savedApiKey = process.env.RESEND_API_KEY;
const savedDomain = process.env.RESEND_EMAIL_DOMAIN;

test("renders recovery email with escaped dynamic URLs and support contact", () => {
  const email = renderEmail("recovery", {
    origin: "https://shop.example",
    actionUrl: 'https://auth.example/reset?token="unsafe"&type=recovery',
    supportEmail: "help@example.org",
  });

  assert.match(email.subject, /Reset your MySupermarket password/);
  assert.match(email.html, /&quot;unsafe&quot;/);
  assert.match(email.html, /help@example\.org/);
  assert.match(email.html, /expires shortly and can only be used once/);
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

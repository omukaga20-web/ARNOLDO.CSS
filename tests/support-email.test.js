const test = require("node:test");
const assert = require("node:assert/strict");
const { sendNewTicketNotification, sendCustomerReplyNotification } = require("../lib/support-email");

const originalEnv = {
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_EMAIL_DOMAIN: process.env.RESEND_EMAIL_DOMAIN,
};

function setEmailConfig() {
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_EMAIL_DOMAIN = "faidi.example";
}

test("sends a safely escaped new-ticket alert to the configured support mailbox", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  setEmailConfig();
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes("/domains?")) {
      return { ok: true, status: 200, async json() { return { data: [{ name: "faidi.example", status: "verified" }] }; } };
    }
    return { ok: true, status: 200, headers: { get() { return "request-1"; } }, async json() { return { id: "email-1" }; } };
  };
  try {
    const result = await sendNewTicketNotification({
      to: "support@example.test",
      ticketReference: "FS-000421",
      subject: "<Late delivery>",
      customerName: "Amina & Co",
      customerEmail: "amina@example.test",
      message: "My order <never arrived>.\nPlease help.",
    });
    assert.deepEqual(result, { id: "email-1" });
    const emailRequest = requests.find(({ url }) => url.endsWith("/emails"));
    const body = JSON.parse(emailRequest.options.body);
    assert.deepEqual(body.to, ["support@example.test"]);
    assert.match(body.subject, /FS-000421/);
    assert.match(body.html, /&lt;Late delivery&gt;/);
    assert.match(body.html, /Amina &amp; Co/);
    assert.match(body.html, /&lt;never arrived&gt;/);
    assert.doesNotMatch(body.html, /<never arrived>/);
  } finally {
    global.fetch = originalFetch;
    if (originalEnv.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalEnv.RESEND_API_KEY;
    if (originalEnv.RESEND_EMAIL_DOMAIN === undefined) delete process.env.RESEND_EMAIL_DOMAIN;
    else process.env.RESEND_EMAIL_DOMAIN = originalEnv.RESEND_EMAIL_DOMAIN;
  }
});

test("sends customer replies to the email address on the ticket", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  setEmailConfig();
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes("/domains?")) {
      return { ok: true, status: 200, async json() { return { data: [{ name: "faidi.example", status: "verified" }] }; } };
    }
    return { ok: true, status: 200, headers: { get() { return null; } }, async json() { return { id: "email-2" }; } };
  };
  try {
    await sendCustomerReplyNotification({
      to: "customer@example.test",
      ticketReference: "FS-000422",
      subject: "Order update",
      message: "We are looking into this.",
    });
    const emailRequest = requests.find(({ url }) => url.endsWith("/emails"));
    assert.deepEqual(JSON.parse(emailRequest.options.body).to, ["customer@example.test"]);
  } finally {
    global.fetch = originalFetch;
    if (originalEnv.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalEnv.RESEND_API_KEY;
    if (originalEnv.RESEND_EMAIL_DOMAIN === undefined) delete process.env.RESEND_EMAIL_DOMAIN;
    else process.env.RESEND_EMAIL_DOMAIN = originalEnv.RESEND_EMAIL_DOMAIN;
  }
});

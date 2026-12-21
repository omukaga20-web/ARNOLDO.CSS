const test = require("node:test");
const assert = require("node:assert/strict");
const getPaymentStatus = require("../functions/payments/status");

test("requires authentication before looking up a payment reference", async () => {
  let statusCode = 200;
  let payload;
  const req = {
    method: "GET",
    query: { reference: "35b0e809-1247-4aa1-a84b-7a0dbeb90587" },
    headers: {},
  };
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; },
  };

  await getPaymentStatus(req, res);

  assert.equal(statusCode, 401);
  assert.deepEqual(payload, { error: "Sign in to view this payment status." });
});

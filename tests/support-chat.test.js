const test = require("node:test");
const assert = require("node:assert/strict");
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

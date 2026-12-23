const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const dispatchApiRequest = require("../api/router");

function createRequest(url, { body = "", contentType = "" } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.url = url;
  req.method = "GET";
  req.headers = { host: "shop.example", "content-type": contentType };
  return req;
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
      this.body = JSON.stringify(payload);
      this.writableEnded = true;
      return this;
    },
    end(body = "") {
      this.body = body;
      this.writableEnded = true;
    },
  };
}

test("dispatches the QR alias without loading unrelated database handlers", async () => {
  const req = createRequest("/api/router?_dispatch=auth%2Fconfig&resource=qr-code");
  const res = createResponse();

  await dispatchApiRequest(req, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"], /image\/svg\+xml/);
  assert.match(res.body, /^<svg\b/);
});

test("rejects malformed JSON before dispatching the route", async () => {
  const req = createRequest("/api/router?_dispatch=auth%2Fconfig", {
    body: "{invalid",
    contentType: "application/json",
  });
  const res = createResponse();

  await dispatchApiRequest(req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(JSON.parse(res.body), { error: "Invalid JSON request body." });
});

test("does not dispatch unknown route names", async () => {
  const req = createRequest("/api/router?_dispatch=not-a-route");
  const res = createResponse();

  await dispatchApiRequest(req, res);

  assert.equal(res.statusCode, 404);
  assert.deepEqual(JSON.parse(res.body), { error: "API route not found." });
});

test("dispatches support administration through the protected handler", async () => {
  const req = createRequest("/api/router?_dispatch=admin%2Fsupport&resource=tickets");
  const res = createResponse();

  await dispatchApiRequest(req, res);

  assert.equal(res.statusCode, 403);
  assert.deepEqual(JSON.parse(res.body), { error: "Active support manager access is required." });
});

test("inventory endpoint requires an authenticated administrator", async () => {
  const req = createRequest("/api/router?_dispatch=admin%2Finventory");
  const res = createResponse();

  await dispatchApiRequest(req, res);

  assert.equal(res.statusCode, 403);
  assert.deepEqual(JSON.parse(res.body), { error: "Administrator access is required." });
});

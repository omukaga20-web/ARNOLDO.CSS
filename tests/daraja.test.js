const test = require("node:test");
const assert = require("node:assert/strict");
const { getProductTotals, normalizeKenyanPhoneNumber } = require("../lib/checkout");
const { getDarajaTimestamp, getStkPassword } = require("../lib/daraja");
const { validateDarajaCallback } = require("../lib/daraja-callback");

test("normalizes Kenyan mobile numbers for Daraja", () => {
  assert.equal(normalizeKenyanPhoneNumber("0712 345 678"), "254712345678");
  assert.equal(normalizeKenyanPhoneNumber("+254 112 345 678"), "254112345678");
  assert.equal(normalizeKenyanPhoneNumber("12345"), null);
});

test("recalculates checkout amount from the current catalog and enforces aggregate stock", () => {
  const products = [{ name: "Rice", price: 250, stock_quantity: 10 }];
  assert.deepEqual(getProductTotals([{ name: "Rice", quantity: 2 }], products), {
    items: [{ name: "Rice", quantity: 2, unitPrice: 250 }],
    amount: 500,
  });
  assert.equal(getProductTotals([{ name: "Rice", quantity: 6 }, { name: "Rice", quantity: 5 }], products), null);
  assert.equal(getProductTotals([{ name: "Rice", quantity: 1, unitPrice: 1 }], products).amount, 250);
});

test("accepts only a provider-confirmed callback matching the saved order", () => {
  const order = {
    amount: 500,
    phoneNumber: "254712345678",
    checkoutRequestId: "ws_CO_12345",
    merchantRequestId: "merchant-123",
  };
  const callback = {
    CheckoutRequestID: "ws_CO_12345",
    MerchantRequestID: "merchant-123",
    ResultCode: 0,
    CallbackMetadata: { Item: [
      { Name: "Amount", Value: 500 },
      { Name: "MpesaReceiptNumber", Value: "QAB12C3DEF" },
      { Name: "PhoneNumber", Value: 254712345678 },
      { Name: "TransactionDate", Value: 20261216120706 },
    ] },
  };
  const verified = {
    CheckoutRequestID: "ws_CO_12345",
    MerchantRequestID: "merchant-123",
    ResultCode: "0",
    ResultDesc: "Processed",
  };

  const outcome = validateDarajaCallback(callback, verified, order);
  assert.equal(outcome.status, "completed");
  assert.equal(outcome.receipt, "QAB12C3DEF");
  assert.equal(outcome.transactionDate, "2026-12-16T09:07:06.000Z");
  assert.equal(validateDarajaCallback({
    ...callback,
    CallbackMetadata: { Item: callback.CallbackMetadata.Item.filter((item) => item.Name !== "TransactionDate") },
  }, verified, order), null);
  assert.equal(validateDarajaCallback({ ...callback, ResultCode: 1032 }, verified, order), null);
  assert.equal(validateDarajaCallback({
    ...callback,
    CallbackMetadata: { Item: [{ Name: "Amount", Value: 1 }] },
  }, verified, order), null);
});

test("formats Daraja timestamp in Nairobi time and creates the STK password", () => {
  const date = new Date("2026-12-16T09:07:06.000Z");
  assert.equal(getDarajaTimestamp(date), "20261216120706");
  assert.equal(getStkPassword("174379", "pass", "20261216120706"), Buffer.from("174379pass20261216120706").toString("base64"));
});

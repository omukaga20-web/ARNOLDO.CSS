const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeKenyanPhone } = require("../lib/kenyan-phone");

test("normalizes Kenyan mobile numbers to E.164", () => {
  for (const [phone, expected] of [
    ["0712 345 678", "+254712345678"],
    ["0712-345-678", "+254712345678"],
    ["(0712) 345 678", "+254712345678"],
    ["+254 712 345 678", "+254712345678"],
    ["254712345678", "+254712345678"],
    ["0112 345 678", "+254112345678"],
    ["+254 112 345 678", "+254112345678"],
  ]) {
    assert.equal(normalizeKenyanPhone(phone), expected);
  }
});

test("rejects emails, malformed numbers, non-Kenyan numbers and non-string values", () => {
  for (const phone of [
    "shopper@example.org",
    "1234567890",
    "071234567",
    "07123456789",
    "+254 212 345 678",
    "0712 ABC 678",
    null,
    712345678,
  ]) {
    assert.equal(normalizeKenyanPhone(phone), null);
  }
});

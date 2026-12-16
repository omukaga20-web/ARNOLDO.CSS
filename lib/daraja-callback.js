const { normalizeKenyanPhoneNumber } = require("./checkout");

function getCallbackValue(items, name) {
  if (!Array.isArray(items)) return undefined;
  return items.find((item) => item?.Name === name)?.Value;
}

function validateDarajaCallback(callback, verified, order) {
  const checkoutRequestId = callback?.CheckoutRequestID;
  const callbackResultCode = Number(callback?.ResultCode);
  const verifiedResultCode = Number(verified?.ResultCode);
  if (
    typeof checkoutRequestId !== "string"
    || checkoutRequestId !== order?.checkoutRequestId
    || verified?.CheckoutRequestID !== checkoutRequestId
    || (order.merchantRequestId && callback?.MerchantRequestID !== order.merchantRequestId)
    || (order.merchantRequestId && verified?.MerchantRequestID !== order.merchantRequestId)
    || !Number.isInteger(callbackResultCode)
    || callbackResultCode !== verifiedResultCode
  ) return null;

  let receipt = null;
  if (verifiedResultCode === 0) {
    const amount = Number(getCallbackValue(callback.CallbackMetadata?.Item, "Amount"));
    const phoneNumber = normalizeKenyanPhoneNumber(getCallbackValue(callback.CallbackMetadata?.Item, "PhoneNumber"));
    const receiptValue = getCallbackValue(callback.CallbackMetadata?.Item, "MpesaReceiptNumber");
    if (
      amount !== order.amount
      || phoneNumber !== order.phoneNumber
      || typeof receiptValue !== "string"
      || !/^[A-Z0-9]{6,16}$/i.test(receiptValue)
    ) return null;
    receipt = receiptValue;
  }

  return {
    resultCode: verifiedResultCode,
    status: verifiedResultCode === 0 ? "completed" : verifiedResultCode === 1032 ? "cancelled" : "failed",
    receipt,
    resultDescription: String(verified.ResultDesc || callback.ResultDesc || "").slice(0, 240),
  };
}

module.exports = { validateDarajaCallback };

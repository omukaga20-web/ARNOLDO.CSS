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
  let transactionDate = null;
  if (verifiedResultCode === 0) {
    const amount = Number(getCallbackValue(callback.CallbackMetadata?.Item, "Amount"));
    const phoneNumber = normalizeKenyanPhoneNumber(getCallbackValue(callback.CallbackMetadata?.Item, "PhoneNumber"));
    const receiptValue = getCallbackValue(callback.CallbackMetadata?.Item, "MpesaReceiptNumber");
    const rawTransactionDate = String(getCallbackValue(callback.CallbackMetadata?.Item, "TransactionDate") || "");
    if (
      amount !== order.amount
      || phoneNumber !== order.phoneNumber
      || typeof receiptValue !== "string"
      || !/^[A-Z0-9]{6,16}$/i.test(receiptValue)
      || !/^\d{14}$/.test(rawTransactionDate)
    ) return null;

    const [, year, month, day, hour, minute, second] = rawTransactionDate.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/) || [];
    const localDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
    if (
      localDate.getUTCFullYear() !== Number(year)
      || localDate.getUTCMonth() !== Number(month) - 1
      || localDate.getUTCDate() !== Number(day)
      || Number(hour) > 23
      || Number(minute) > 59
      || Number(second) > 59
    ) return null;
    transactionDate = new Date(localDate.getTime() - 3 * 60 * 60 * 1000).toISOString();
    receipt = receiptValue;
  }

  return {
    resultCode: verifiedResultCode,
    status: verifiedResultCode === 0 ? "completed" : verifiedResultCode === 1032 ? "cancelled" : "failed",
    receipt,
    transactionDate,
    resultDescription: String(verified.ResultDesc || callback.ResultDesc || "").slice(0, 240),
  };
}

module.exports = { validateDarajaCallback };

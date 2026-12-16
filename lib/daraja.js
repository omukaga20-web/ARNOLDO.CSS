const DARAJA_SANDBOX_URL = "https://sandbox.safaricom.co.ke";
const DARAJA_PRODUCTION_URL = "https://api.safaricom.co.ke";
const TOKEN_TIMEOUT_MS = 10000;
const REQUEST_TIMEOUT_MS = 15000;
let cachedToken = null;

function getDarajaConfig() {
  const consumerKey = process.env.DARAJA_CONSUMER_KEY?.trim();
  const consumerSecret = process.env.DARAJA_CONSUMER_SECRET?.trim();
  const shortcode = process.env.DARAJA_SHORTCODE?.trim();
  const passkey = process.env.DARAJA_PASSKEY?.trim();
  const environment = (process.env.DARAJA_ENVIRONMENT || "sandbox").trim().toLowerCase();
  const transactionType = process.env.DARAJA_TRANSACTION_TYPE?.trim() || "CustomerPayBillOnline";

  if (!consumerKey || !consumerSecret || !/^\d{5,7}$/.test(shortcode || "") || !passkey) {
    throw new Error("Safaricom Daraja credentials are not configured. Add the Daraja consumer key, consumer secret, shortcode, and passkey in the project environment settings.");
  }
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("DARAJA_ENVIRONMENT must be sandbox or production.");
  }
  if (!["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(transactionType)) {
    throw new Error("DARAJA_TRANSACTION_TYPE must be CustomerPayBillOnline or CustomerBuyGoodsOnline.");
  }

  const callbackUrl = getCallbackUrl();
  return {
    consumerKey,
    consumerSecret,
    shortcode,
    passkey,
    environment,
    transactionType,
    baseUrl: environment === "production" ? DARAJA_PRODUCTION_URL : DARAJA_SANDBOX_URL,
    callbackUrl,
  };
}

function getCallbackUrl() {
  const configuredUrl = process.env.DARAJA_CALLBACK_URL?.trim();
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL
    || process.env.VERCEL_URL
    || process.env.V0_BUILD_URL;
  const candidate = configuredUrl || (host ? `https://${host.replace(/^https?:\/\//i, "")}/api/payments/callback` : "");

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("A public HTTPS callback URL is required for Daraja. Set DARAJA_CALLBACK_URL or deploy to a public Vercel URL.");
  }
  if (url.protocol !== "https:" || !url.hostname || url.hostname === "localhost" || url.hostname.endsWith(".localhost")) {
    throw new Error("Daraja callbacks must use a public HTTPS URL.");
  }
  if (url.pathname !== "/api/payments/callback" || url.search || url.hash) {
    throw new Error("DARAJA_CALLBACK_URL must point exactly to /api/payments/callback.");
  }
  return url.toString();
}

function getDarajaTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`;
}

function getStkPassword(shortcode, passkey, timestamp) {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
}

async function requestJson(url, options, operation) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const timeout = error?.name === "TimeoutError" || error?.name === "AbortError";
    const failure = new Error(timeout
      ? `Safaricom ${operation} timed out; the request may still be processing.`
      : `Safaricom ${operation} is temporarily unavailable; check payment status before retrying.`);
    failure.ambiguous = operation === "STK Push";
    throw failure;
  }

  const rawBody = await response.text();
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || typeof payload !== "object" || Array.isArray(payload)) {
    const error = new Error(getProviderMessage(payload) || `Safaricom ${operation} returned an invalid response (HTTP ${response.status}).`);
    error.statusCode = response.status;
    error.ambiguous = operation === "STK Push" && (response.status >= 500 || response.ok);
    error.providerPayload = payload;
    throw error;
  }
  return payload;
}

function getProviderMessage(payload) {
  const message = payload?.errorMessage
    || payload?.error_description
    || payload?.ResponseDescription
    || payload?.ResponseDesc
    || payload?.ResultDesc;
  return typeof message === "string" && message.trim() ? message.trim().slice(0, 240) : null;
}

async function getAccessToken(config) {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30000 && cachedToken.environment === config.environment) {
    return cachedToken.value;
  }

  let response;
  try {
    response = await fetch(`${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64")}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    throw new Error("Safaricom authentication is temporarily unavailable.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || typeof payload?.access_token !== "string" || !payload.access_token) {
    throw new Error("Safaricom rejected the Daraja credentials or returned an invalid access token response.");
  }

  const expiresIn = Number(payload.expires_in);
  cachedToken = {
    value: payload.access_token,
    environment: config.environment,
    expiresAt: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000,
  };
  return cachedToken.value;
}

async function sendDarajaStkPush({ amount, phoneNumber, reference }) {
  const config = getDarajaConfig();
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("The checkout amount is invalid.");
  if (!/^254(?:1|7)\d{8}$/.test(phoneNumber || "")) throw new Error("Enter a valid Kenyan M-Pesa phone number.");
  if (typeof reference !== "string" || !/^[0-9a-f-]{36}$/i.test(reference)) throw new Error("The checkout reference is invalid.");

  const timestamp = getDarajaTimestamp();
  const accessToken = await getAccessToken(config);
  const payload = await requestJson(`${config.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: config.shortcode,
      Password: getStkPassword(config.shortcode, config.passkey, timestamp),
      Timestamp: timestamp,
      TransactionType: config.transactionType,
      Amount: amount,
      PartyA: phoneNumber,
      PartyB: config.shortcode,
      PhoneNumber: phoneNumber,
      CallBackURL: config.callbackUrl,
      AccountReference: reference.replace(/-/g, "").slice(0, 12),
      TransactionDesc: "Store order payment",
    }),
  }, "STK Push");

  if (String(payload.ResponseCode) !== "0"
    || typeof payload.CheckoutRequestID !== "string"
    || typeof payload.MerchantRequestID !== "string") {
    const error = new Error(getProviderMessage(payload) || "Safaricom did not accept the STK Push request.");
    error.statusCode = 400;
    error.providerPayload = payload;
    throw error;
  }

  return {
    checkoutRequestId: payload.CheckoutRequestID,
    merchantRequestId: payload.MerchantRequestID,
    customerMessage: typeof payload.CustomerMessage === "string" ? payload.CustomerMessage.slice(0, 240) : null,
  };
}

async function queryDarajaStkPush(checkoutRequestId) {
  const config = getDarajaConfig();
  if (typeof checkoutRequestId !== "string" || !checkoutRequestId.startsWith("ws_CO_")) {
    throw new Error("The Daraja checkout request ID is invalid.");
  }

  const timestamp = getDarajaTimestamp();
  const accessToken = await getAccessToken(config);
  const payload = await requestJson(`${config.baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: config.shortcode,
      Password: getStkPassword(config.shortcode, config.passkey, timestamp),
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  }, "STK status query");

  if (String(payload.CheckoutRequestID || "") !== checkoutRequestId || String(payload.ResponseCode) !== "0") {
    const error = new Error(getProviderMessage(payload) || "Safaricom could not verify this STK request.");
    error.statusCode = 503;
    throw error;
  }
  return payload;
}

module.exports = {
  getDarajaConfig,
  getDarajaTimestamp,
  getStkPassword,
  queryDarajaStkPush,
  sendDarajaStkPush,
};

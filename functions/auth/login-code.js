const { isSameOrigin, sendJson } = require("../../lib/http");
const {
  WINDOW_MS,
  getEmailConfig,
  renderLoginCodeEmail,
  requestIp,
  sendResendEmail,
} = require("../../lib/auth-email");
const { consumeRateLimit } = require("../../lib/auth-rate-limit");
const {
  RESEND_COOLDOWN_MS,
  createLoginChallenge,
  createSessionTokenForEmail,
  deleteLoginChallenge,
  getResendCooldownSeconds,
  maskEmail,
  normalizeIdentifier,
  verifyLoginCode,
  verifyPasswordCredentials,
} = require("../../lib/login-verification");

const REQUEST_IP_LIMIT = 15;
const REQUEST_ACCOUNT_LIMIT = 5;
const VERIFY_IP_LIMIT = 30;

const CODE_PATTERN = /^\d{5}$/;

async function requestLoginCode(req, res, identifier, password) {
  try {
    if (!await consumeRateLimit(`login-code:request:${requestIp(req)}`, REQUEST_IP_LIMIT, WINDOW_MS)) {
      return sendJson(res, 429, { error: "Too many attempts. Please wait a little and try again." });
    }
    if (!await consumeRateLimit(`login-code:account:${identifier}`, REQUEST_ACCOUNT_LIMIT, WINDOW_MS)) {
      return sendJson(res, 429, { error: "Too many codes requested for this account. Please wait a little and try again." });
    }
  } catch (error) {
    console.error("[auth-email] login_code_throttle_unavailable", { name: error?.name || "unknown_error" });
    return sendJson(res, 503, { error: "Sign-in is temporarily unavailable. Please try again later." });
  }

  let user;
  try {
    user = await verifyPasswordCredentials(identifier, password);
  } catch (error) {
    if (error?.message === "supabase_auth_rate_limited") {
      return sendJson(res, 429, { error: "Too many attempts. Please wait a little and try again." });
    }
    console.error("[auth-email] login_code_password_check_failed", {
      category: error?.message || "unknown_error",
      providerStatus: Number.isFinite(Number(error?.statusCode)) ? Number(error.statusCode) : undefined,
    });
    return sendJson(res, 503, { error: "Sign-in is temporarily unavailable. Please try again later." });
  }

  if (!user) return sendJson(res, 401, { error: "The email/phone or password is incorrect." });
  if (!user.email) {
    return sendJson(res, 400, { error: "This account has no email address, so a confirmation code can’t be sent. Contact support for help." });
  }

  let retryAfterSeconds = 0;
  try {
    retryAfterSeconds = await getResendCooldownSeconds(user.id);
  } catch (error) {
    console.error("[auth-email] login_code_cooldown_check_failed", { name: error?.name || "unknown_error" });
    return sendJson(res, 503, { error: "Sign-in is temporarily unavailable. Please try again later." });
  }
  if (retryAfterSeconds > 0) {
    return sendJson(res, 429, {
      error: `A code was sent recently. Wait ${retryAfterSeconds} seconds before requesting a new one.`,
      code: "resend_cooldown",
      retryAfterSeconds,
    });
  }

  let challenge = null;
  try {
    const emailConfig = getEmailConfig();
    challenge = await createLoginChallenge({ userId: user.id, email: user.email, identifier });
    const message = renderLoginCodeEmail({
      origin: new URL(req.headers.origin).origin,
      code: challenge.code,
      supportEmail: emailConfig.supportEmail,
    });
    await sendResendEmail({ to: user.email, ...message });
    const masked = maskEmail(user.email);
    return sendJson(res, 200, {
      sent: true,
      email: masked,
      expiresInSeconds: challenge.expiresInSeconds,
      resendInSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
      message: `We sent a 5-digit confirmation code to ${masked}. Enter it below to finish signing in.`,
    });
  } catch (error) {
    if (challenge) await deleteLoginChallenge(challenge.id).catch(() => {});
    const status = Number(error?.statusCode);
    console.error("[auth-email] login_code_delivery_failed", {
      category: error?.message || "unknown_error",
      providerStatus: Number.isFinite(status) ? status : undefined,
      providerCode: error?.providerCode,
      requestId: error?.requestId,
    });
    return sendJson(res, 503, { error: "We couldn’t send your confirmation code right now. Please try again in a moment." });
  }
}

async function confirmLoginCode(req, res, identifier, code) {
  try {
    if (!await consumeRateLimit(`login-code:verify:${requestIp(req)}`, VERIFY_IP_LIMIT, WINDOW_MS)) {
      return sendJson(res, 429, { error: "Too many attempts. Please wait a little and try again." });
    }
  } catch (error) {
    console.error("[auth-email] login_code_throttle_unavailable", { name: error?.name || "unknown_error" });
    return sendJson(res, 503, { error: "Sign-in is temporarily unavailable. Please try again later." });
  }

  try {
    const result = await verifyLoginCode({ identifier, code });
    if (result.status === "expired") {
      return sendJson(res, 410, { error: "That code has expired. Send a new code to continue.", code: "expired" });
    }
    if (result.status === "locked") {
      return sendJson(res, 429, { error: "Too many incorrect codes. Send a new code and try again.", code: "locked" });
    }
    if (result.status === "invalid") {
      const tries = result.attemptsLeft === 1 ? "try" : "tries";
      return sendJson(res, 401, {
        error: `That code isn’t right. ${result.attemptsLeft} ${tries} remaining.`,
        code: "invalid",
        attemptsLeft: result.attemptsLeft,
      });
    }
    const session = await createSessionTokenForEmail(result.email);
    return sendJson(res, 200, { verified: true, tokenHash: session.tokenHash, type: session.type });
  } catch (error) {
    console.error("[auth-email] login_code_verification_failed", {
      category: error?.message || "unknown_error",
      providerStatus: Number.isFinite(Number(error?.statusCode)) ? Number(error.statusCode) : undefined,
      providerCode: error?.providerCode,
    });
    return sendJson(res, 503, { error: "We couldn’t confirm your sign-in right now. Please try again." });
  }
}

module.exports = async function confirmLoginWithEmailCode(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Request not allowed." });

  const action = String(req.body?.action || "");
  const identifier = normalizeIdentifier(req.body?.identifier);
  if (!identifier || identifier.length > 254) {
    return sendJson(res, 400, { error: "Enter the email address or phone number on your account." });
  }

  if (action === "request") {
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!password || password.length > 128) {
      return sendJson(res, 400, { error: "Enter your password to continue." });
    }
    return requestLoginCode(req, res, identifier, password);
  }

  if (action === "verify") {
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (!CODE_PATTERN.test(code)) {
      return sendJson(res, 400, { error: "Enter the 5-digit code from your email." });
    }
    return confirmLoginCode(req, res, identifier, code);
  }

  return sendJson(res, 400, { error: "Invalid login confirmation request." });
};

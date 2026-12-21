const { isSameOrigin, sendJson } = require("../../lib/http");
const {
  WINDOW_MS,
  RESET_LIMIT,
  assertVerifiedSenderDomain,
  createSignupLink,
  getEmailConfig,
  renderEmail,
  requestIp,
  sendResendEmail,
} = require("../../lib/auth-email");
const { consumeRateLimit } = require("../../lib/auth-rate-limit");
const { normalizeKenyanPhone } = require("../../lib/kenyan-phone");

const GENERIC_RESPONSE = {
  message: "If this address can be registered, you’ll receive a confirmation email. If you already have an account, sign in or reset your password.",
};

function signupRedirect(req, redirectTo) {
  if (typeof redirectTo !== "string" || redirectTo.length > 2048) return null;
  try {
    const requested = new URL(redirectTo);
    const requestOrigin = new URL(req.headers.origin);
    const configuredRedirect = process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL;
    const configured = configuredRedirect ? new URL(configuredRedirect) : null;
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL;
    const siteOrigin = siteUrl ? new URL(siteUrl).origin : null;
    const allowedOrigins = new Set([requestOrigin.origin, configured?.origin, siteOrigin].filter(Boolean));
    const allowedPaths = new Set(["/auth/callback", configured?.pathname].filter(Boolean));
    if (!allowedOrigins.has(requested.origin) || !allowedPaths.has(requested.pathname)) return null;
    if (requested.searchParams.get("next") !== "/account") return null;
    if (requested.username || requested.password || requested.hash) return null;
    return requested.toString();
  } catch {
    return null;
  }
}

module.exports = async function createAccountWithEmailConfirmation(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Request not allowed." });

  try {
    if (!await consumeRateLimit(`signup:${requestIp(req)}`, RESET_LIMIT, WINDOW_MS)) {
      return sendJson(res, 429, { error: "Too many attempts. Please wait before trying again." });
    }
  } catch (error) {
    console.error("[auth-email] signup_throttle_unavailable", { name: error?.name || "unknown_error" });
    return sendJson(res, 503, { error: "Account creation is temporarily unavailable. Please try again later." });
  }

  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const fullName = String(req.body?.fullName || "").trim();
  const phone = normalizeKenyanPhone(req.body?.phone);
  const termsAccepted = req.body?.terms === true;
  const redirectTo = signupRedirect(req, req.body?.redirectTo);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return sendJson(res, 400, { error: "Enter a valid email address." });
  }
  if (password.length < 8 || password.length > 128) {
    return sendJson(res, 400, { error: "Choose a password between 8 and 128 characters." });
  }
  if (fullName.length < 2 || fullName.length > 120) {
    return sendJson(res, 400, { error: "Enter a name between 2 and 120 characters." });
  }
  if (!phone) {
    return sendJson(res, 400, { error: "Enter a valid Kenyan phone number, such as 0712 345 678 or +254 712 345 678." });
  }
  if (!termsAccepted) return sendJson(res, 400, { error: "Accept the terms and conditions to create an account." });
  if (!redirectTo) return sendJson(res, 400, { error: "The confirmation link could not be prepared. Refresh the page and try again." });

  try {
    const emailConfig = getEmailConfig();
    await assertVerifiedSenderDomain(emailConfig.apiKey, emailConfig.domain);
    const actionUrl = await createSignupLink({
      email,
      password,
      redirectTo,
      data: { full_name: fullName, phone_number: phone },
    });
    const message = renderEmail("signup", {
      origin: new URL(req.headers.origin).origin,
      actionUrl,
      supportEmail: emailConfig.supportEmail,
    });
    await sendResendEmail({ to: email, ...message });
    return sendJson(res, 202, GENERIC_RESPONSE);
  } catch (error) {
    const status = Number(error?.statusCode);
    const providerCode = String(error?.providerCode || "").toLowerCase();
    if (error.message === "supabase_signup_link_failed" && ["email_exists", "user_already_exists"].includes(providerCode)) {
      return sendJson(res, 202, GENERIC_RESPONSE);
    }
    if (error.message === "supabase_signup_link_failed" && providerCode === "weak_password") {
      return sendJson(res, 400, { error: "Choose a stronger password and try again." });
    }
    console.error("[auth-email] signup_email_delivery_failed", {
      category: error?.message || "unknown_error",
      providerStatus: Number.isFinite(status) ? status : undefined,
      providerCode: error?.providerCode,
      requestId: error?.requestId,
    });
    return sendJson(res, 503, { error: "Account confirmation is temporarily unavailable. Please try again later." });
  }
};

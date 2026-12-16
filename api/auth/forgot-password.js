const { isSameOrigin, sendJson } = require("../../lib/http");
const {
  RESET_LIMIT,
  WINDOW_MS,
  createRecoveryLink,
  getEmailConfig,
  renderEmail,
  requestIp,
  sendResendEmail,
} = require("../../lib/auth-email");
const { consumeRateLimit } = require("../../lib/auth-rate-limit");

const GENERIC_RESPONSE = {
  message: "If an account matches that email, password reset instructions will arrive shortly.",
};

function recoveryRedirect(req, redirectTo) {
  if (typeof redirectTo !== "string" || redirectTo.length > 2048) return null;
  try {
    const requested = new URL(redirectTo);
    const requestOrigin = new URL(req.headers.origin);
    const configuredRedirect = process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL;
    const configuredOrigin = configuredRedirect ? new URL(configuredRedirect).origin : null;
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL;
    const siteOrigin = siteUrl ? new URL(siteUrl).origin : null;
    const allowedOrigins = new Set([requestOrigin.origin, configuredOrigin, siteOrigin].filter(Boolean));
    if (!allowedOrigins.has(requested.origin)) return null;
    if (requested.searchParams.get("next") !== "/reset-password") return null;
    if (requested.username || requested.password || requested.hash) return null;
    return requested.toString();
  } catch {
    return null;
  }
}

module.exports = async function requestPasswordReset(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Request not allowed." });
  try {
    if (!await consumeRateLimit(`reset:${requestIp(req)}`, RESET_LIMIT, WINDOW_MS)) {
      return sendJson(res, 429, { error: "Too many requests. Please wait before trying again." });
    }
  } catch (error) {
    console.error("[auth-email] password_reset_throttle_unavailable", { name: error?.name || "unknown_error" });
    return sendJson(res, 503, { error: "Password reset is temporarily unavailable. Please try again later." });
  }

  const email = String(req.body?.email || "").trim().toLowerCase();
  const redirectTo = recoveryRedirect(req, req.body?.redirectTo);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !redirectTo) {
    return sendJson(res, 400, { error: "Enter a valid email address and request a new reset link." });
  }

  try {
    const emailConfig = getEmailConfig();
    const actionUrl = await createRecoveryLink(email, redirectTo);
    const message = renderEmail("recovery", {
      origin: new URL(req.headers.origin).origin,
      actionUrl,
      supportEmail: emailConfig.supportEmail,
    });
    await sendResendEmail({ to: email, ...message });
    return sendJson(res, 202, GENERIC_RESPONSE);
  } catch (error) {
    const status = Number(error?.statusCode);
    if (status >= 400 && status < 500 && error.message === "supabase_recovery_link_failed") {
      return sendJson(res, 202, GENERIC_RESPONSE);
    }
    console.error("[auth-email] password_reset_delivery_failed", {
      category: error?.message || "unknown_error",
      providerStatus: Number.isFinite(status) ? status : undefined,
      providerCode: error?.providerCode,
      requestId: error?.requestId,
    });
    return sendJson(res, 503, { error: "Password reset is temporarily unavailable. Please try again later." });
  }
};

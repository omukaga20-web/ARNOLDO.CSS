const { isSameOrigin, sendJson } = require("../../lib/http");
const {
  NOTIFICATION_WINDOW_MS,
  getAuthenticatedUser,
  getEmailConfig,
  renderEmail,
  sendResendEmail,
} = require("../../lib/auth-email");
const { consumeRateLimit } = require("../../lib/auth-rate-limit");

const EVENT_TEMPLATES = new Map([
  ["password-changed", "passwordChanged"],
  ["login-security", "loginSecurity"],
  ["new-device", "newDevice"],
  ["passkey-added", "passkeyAdded"],
  ["passkey-removed", "passkeyRemoved"],
  ["email-change", "emailChange"],
  ["mfa-enabled", "mfaEnabled"],
  ["mfa-disabled", "mfaDisabled"],
]);

module.exports = async function sendAccountNotification(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Request not allowed." });
  const event = String(req.body?.event || "");
  if (!EVENT_TEMPLATES.has(event)) return sendJson(res, 400, { error: "Invalid notification type." });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return sendJson(res, 401, { error: "Authentication required." });
    if (!await consumeRateLimit(`notification:${event}:${user.id}`, 1, NOTIFICATION_WINDOW_MS)) {
      return sendJson(res, 202, { sent: true });
    }

    const emailConfig = getEmailConfig();
    const type = EVENT_TEMPLATES.get(event);
    const message = renderEmail(type, {
      origin: new URL(req.headers.origin).origin,
      supportEmail: emailConfig.supportEmail,
    });
    const result = await sendResendEmail({ to: user.email, ...message });
    return sendJson(res, 202, { sent: true, id: result.id });
  } catch (error) {
    console.error("[auth-email] account_notification_failed", {
      category: error?.message || "unknown_error",
      providerStatus: Number.isFinite(Number(error?.statusCode)) ? Number(error.statusCode) : undefined,
      providerCode: error?.providerCode,
      requestId: error?.requestId,
    });
    return sendJson(res, 503, { error: "The security email could not be sent right now." });
  }
};

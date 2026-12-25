const { isSameOrigin, sendJson } = require("../../lib/http");
const { WINDOW_MS, getAuthenticatedUser } = require("../../lib/auth-email");
const { consumeRateLimit } = require("../../lib/auth-rate-limit");

const RESEND_LIMIT = 3;

module.exports = async function resendVerificationEmail(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Request not allowed." });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return sendJson(res, 401, { error: "Authentication required." });
    if (!await consumeRateLimit(`resend-verification:${user.id}`, RESEND_LIMIT, WINDOW_MS)) {
      return sendJson(res, 429, { error: "Too many email requests. Please wait a little and try again." });
    }

    const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY
      || process.env.SUPABASE_ANON_KEY
      || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
      || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) throw new Error("supabase_resend_not_configured");

    const redirectTo = `${new URL(req.headers.origin).origin}/auth/callback?next=%2Faccount`;
    const response = await fetch(`${new URL(supabaseUrl).origin}/auth/v1/resend`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "signup",
        email: user.email,
        options: { email_redirect_to: redirectTo },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const providerStatus = response.status;
      console.error("[auth-email] verification_resend_failed", { providerStatus });
      if (providerStatus === 429) {
        return sendJson(res, 429, { error: "Too many email requests. Please wait a little and try again." });
      }
      return sendJson(res, 503, { error: "The verification email could not be sent right now." });
    }
    return sendJson(res, 202, { sent: true });
  } catch (error) {
    console.error("[auth-email] verification_resend_error", { name: error?.name || "unknown_error" });
    return sendJson(res, 503, { error: "The verification email could not be sent right now." });
  }
};

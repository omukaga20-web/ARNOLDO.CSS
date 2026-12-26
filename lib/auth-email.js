const WINDOW_MS = 15 * 60 * 1000;
const RESET_LIMIT = 5;
const NOTIFICATION_WINDOW_MS = 5 * 60 * 1000;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function normalizedDomain() {
  const domain = String(process.env.RESEND_EMAIL_DOMAIN || "").trim().toLowerCase();
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    throw new Error("resend_domain_not_configured");
  }
  return domain;
}

function getEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const domain = normalizedDomain();
  if (!apiKey) throw new Error("resend_api_key_not_configured");
  return {
    apiKey,
    domain,
    from: `FAIDI STORES <no-reply@${domain}>`,
    supportEmail: process.env.RESEND_SUPPORT_EMAIL || "faidiagrostores@gmail.com",
  };
}

function emailLayout({ origin, heading, intro, buttonText, buttonUrl, notice, supportEmail }) {
  const safeOrigin = escapeHtml(origin);
  const safeHeading = escapeHtml(heading);
  const safeIntro = escapeHtml(intro);
  const safeButtonText = escapeHtml(buttonText);
  const safeButtonUrl = escapeHtml(buttonUrl);
  const safeNotice = escapeHtml(notice);
  const safeSupportEmail = escapeHtml(supportEmail);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${safeHeading}</title></head><body style="margin:0;background:#f2f6f3;color:#183126;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f6f3;padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e2ebe5;border-radius:14px;overflow:hidden"><tr><td align="center" style="padding:28px 24px 16px"><img src="${safeOrigin}/app-icon-192.png" width="56" height="56" alt="FAIDI STORES" style="display:block;border-radius:12px"><p style="margin:12px 0 0;color:#1f704a;font-size:13px;font-weight:700;letter-spacing:1.4px">FAIDI STORES</p></td></tr><tr><td style="padding:8px 28px 28px;text-align:center"><h1 style="margin:0 0 14px;color:#183126;font-size:24px;line-height:1.3">${safeHeading}</h1><p style="margin:0 0 24px;color:#52665a;font-size:16px;line-height:1.6">${safeIntro}</p><a href="${safeButtonUrl}" style="display:inline-block;padding:14px 24px;border-radius:8px;background:#1f704a;color:#fff;font-size:15px;font-weight:700;line-height:1.4;text-decoration:none">${safeButtonText}</a><p style="margin:24px 0 0;color:#718078;font-size:13px;line-height:1.65">${safeNotice}</p></td></tr><tr><td style="padding:18px 22px;border-top:1px solid #e8eee9;text-align:center;color:#718078;font-size:12px;line-height:1.6">Need help? <a href="mailto:${safeSupportEmail}" style="color:#1f704a">${safeSupportEmail}</a><br>FAIDI STORES · Quality products . Great value. Great prices. Convenience Shopping.</td></tr></table></td></tr></table></body></html>`;
}

function renderEmail(type, { origin, actionUrl, supportEmail }) {
  const templates = {
    signup: {
      subject: "Confirm your FAIDI STORES account",
      heading: "Confirm your email",
      intro: "Finish creating your FAIDI STORES account by confirming this email address.",
      buttonText: "Confirm my email",
      actionUrl,
      notice: "If you did not create this account, you can safely ignore this message.",
    },
    recovery: {
      subject: "Reset your FAIDI STORES password",
      heading: "Reset your password",
      intro: "We received a request to reset the password for your FAIDI STORES account.",
      buttonText: "Choose a new password",
      actionUrl,
      notice: "This secure link expires shortly and can only be used once. If you did not request a reset, ignore this message; your password will remain unchanged.",
    },
    passwordChanged: {
      subject: "Your FAIDI STORES password was changed",
      heading: "Your password was changed",
      intro: "The password for your FAIDI STORES account was successfully updated.",
      buttonText: "Sign in to your account",
      actionUrl: `${origin}/login`,
      notice: "If you did not make this change, reset your password immediately and contact support. For your security, we will never ask you to send us your password.",
    },
    loginSecurity: {
      subject: "New sign-in to your FAIDI STORES account",
      heading: "A new sign-in was detected",
      intro: "Your FAIDI STORES account was just used to sign in.",
      buttonText: "Review your account",
      actionUrl: `${origin}/account`,
      notice: "If this was you, no action is needed. If you do not recognize this sign-in, reset your password and contact support. We do not include passwords or sign-in tokens in these notices.",
    },
    newDevice: {
      subject: "A new device signed in to your FAIDI STORES account",
      heading: "New device sign-in",
      intro: "A device we have not seen before just signed in to your FAIDI STORES account.",
      buttonText: "Review your account",
      actionUrl: `${origin}/account#security`,
      notice: "If this was you, no action is needed. If you do not recognize this device, sign out of all other devices, reset your password and contact support.",
    },
    passkeyAdded: {
      subject: "A passkey was added to your FAIDI STORES account",
      heading: "New passkey added",
      intro: "A new passkey was just registered so you can sign in with your fingerprint, face or screen lock.",
      buttonText: "Review your passkeys",
      actionUrl: `${origin}/account#security`,
      notice: "If you did not add this passkey, remove it from your account and change your password immediately, then contact support.",
    },
    passkeyRemoved: {
      subject: "A passkey was removed from your FAIDI STORES account",
      heading: "Passkey removed",
      intro: "A passkey was removed from your FAIDI STORES account and can no longer be used to sign in.",
      buttonText: "Review your passkeys",
      actionUrl: `${origin}/account#security`,
      notice: "If you did not remove this passkey, change your password immediately and contact support.",
    },
    emailChange: {
      subject: "We received a request to change your FAIDI STORES email",
      heading: "Email change requested",
      intro: "Someone asked to change the email address linked to your FAIDI STORES account. A confirmation link was sent to the new address.",
      buttonText: "Review your account",
      actionUrl: `${origin}/account#profile`,
      notice: "If you did not request this change, do not approve it. Change your password immediately and contact support. Your email will not change until the new address is confirmed.",
    },
    mfaEnabled: {
      subject: "Two-factor authentication is on for FAIDI STORES",
      heading: "Two-factor authentication enabled",
      intro: "Two-factor authentication was turned on for your FAIDI STORES account. You will be asked for a verification code from your authenticator app when you sign in.",
      buttonText: "Review your security",
      actionUrl: `${origin}/account#security`,
      notice: "If you did not make this change, contact support immediately.",
    },
    mfaDisabled: {
      subject: "Two-factor authentication was turned off",
      heading: "Two-factor authentication disabled",
      intro: "Two-factor authentication was turned off for your FAIDI STORES account.",
      buttonText: "Review your security",
      actionUrl: `${origin}/account#security`,
      notice: "If you did not make this change, secure your account now by changing your password, reviewing your devices and contacting support.",
    },
  };
  const template = templates[type];
  if (!template) throw new Error("email_template_not_found");
  return {
    subject: template.subject,
    html: emailLayout({
      origin,
      heading: template.heading,
      intro: template.intro,
      buttonText: template.buttonText,
      buttonUrl: template.actionUrl,
      notice: template.notice,
      supportEmail,
    }),
  };
}

function renderLoginCodeEmail({ origin, code, supportEmail }) {
  const safeOrigin = escapeHtml(origin);
  const safeCode = escapeHtml(code);
  const safeSupportEmail = escapeHtml(supportEmail);
  return {
    subject: "Your FAIDI STORES sign-in code",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Your FAIDI STORES sign-in code</title></head><body style="margin:0;background:#f2f6f3;color:#183126;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f6f3;padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e2ebe5;border-radius:14px;overflow:hidden"><tr><td align="center" style="padding:28px 24px 16px"><img src="${safeOrigin}/app-icon-192.png" width="56" height="56" alt="FAIDI STORES" style="display:block;border-radius:12px"><p style="margin:12px 0 0;color:#1f704a;font-size:13px;font-weight:700;letter-spacing:1.4px">FAIDI STORES</p></td></tr><tr><td style="padding:8px 28px 28px;text-align:center"><h1 style="margin:0 0 14px;color:#183126;font-size:24px;line-height:1.3">Confirm your sign-in</h1><p style="margin:0 0 22px;color:#52665a;font-size:16px;line-height:1.6">Enter this 5-digit code to finish signing in to your FAIDI STORES account.</p><p style="display:inline-block;margin:0 0 22px;padding:16px 24px;border:1px solid #e2ebe5;border-radius:10px;background:#f2f6f3;color:#183126;font-family:Arial,Helvetica,sans-serif;font-size:32px;font-weight:700;letter-spacing:10px;line-height:1.2">${safeCode}</p><p style="margin:0;color:#718078;font-size:13px;line-height:1.65">This code expires in 10 minutes and can be used once. We will never ask for it by phone or chat. If you did not try to sign in, do not share this code: reset your password and contact support right away.</p></td></tr><tr><td style="padding:18px 22px;border-top:1px solid #e8eee9;text-align:center;color:#718078;font-size:12px;line-height:1.6">Need help? <a href="mailto:${safeSupportEmail}" style="color:#1f704a">${safeSupportEmail}</a><br>FAIDI STORES · Quality products . Great value. Great prices. Convenience Shopping.</td></tr></table></td></tr></table></body></html>`,
  };
}

function requestIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || String(req.headers["x-real-ip"] || req.socket?.remoteAddress || "unknown");
}

let verifiedDomainCache = { checkedAt: 0, verified: false };

async function assertVerifiedSenderDomain(apiKey, domain) {
  const now = Date.now();
  if (verifiedDomainCache.checkedAt > now - 30000) {
    if (!verifiedDomainCache.verified) throw new Error("resend_domain_not_verified");
    return;
  }

  const response = await fetch("https://api.resend.com/domains?limit=100", {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("resend_domain_status_failed");
    error.statusCode = response.status;
    error.providerCode = "domain_status_unavailable";
    throw error;
  }

  const verified = Array.isArray(result.data) && result.data.some((item) =>
    String(item.name || "").toLowerCase() === domain && item.status === "verified",
  );
  verifiedDomainCache = { checkedAt: now, verified };
  if (!verified) throw new Error("resend_domain_not_verified");
}

async function sendResendEmail({ to, subject, html }) {
  const { apiKey, domain, from } = getEmailConfig();
  await assertVerifiedSenderDomain(apiKey, domain);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) {
    const error = new Error("resend_delivery_failed");
    error.statusCode = response.status;
    error.providerCode = result.error?.name || result.error?.code || "provider_error";
    error.requestId = response.headers.get("x-request-id") || null;
    throw error;
  }
  return { id: result.id || null };
}

async function createSignupLink({ email, password, redirectTo, data }) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) throw new Error("supabase_admin_not_configured");
  const baseUrl = new URL(supabaseUrl);
  if (baseUrl.protocol !== "https:" && baseUrl.hostname !== "localhost") {
    throw new Error("supabase_url_must_use_https");
  }
  const response = await fetch(`${baseUrl.origin}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "signup", email, password, redirect_to: redirectTo, data }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("supabase_signup_link_failed");
    error.statusCode = response.status;
    // Supabase sends a numeric `code` alongside the machine-readable `error_code`.
    error.providerCode = result.error_code || result.code || "auth_provider_error";
    throw error;
  }
  if (typeof result.action_link !== "string" || !result.action_link.startsWith(`${baseUrl.origin}/auth/v1/verify?`)) {
    throw new Error("supabase_signup_link_invalid");
  }
  return result.action_link;
}

async function createRecoveryLink(email, redirectTo) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) throw new Error("supabase_admin_not_configured");
  const baseUrl = new URL(supabaseUrl);
  if (baseUrl.protocol !== "https:" && baseUrl.hostname !== "localhost") {
    throw new Error("supabase_url_must_use_https");
  }
  const response = await fetch(`${baseUrl.origin}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "recovery", email, redirect_to: redirectTo }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("supabase_recovery_link_failed");
    error.statusCode = response.status;
    error.providerCode = result.error_code || result.code || "auth_provider_error";
    throw error;
  }
  if (typeof result.action_link !== "string" || !result.action_link.startsWith(`${baseUrl.origin}/auth/v1/verify?`)) {
    throw new Error("supabase_recovery_link_invalid");
  }
  return result.action_link;
}

function tokenAssuranceLevel(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split(".")[1] || "", "base64url").toString("utf8"));
    return payload?.aal === "aal2" ? "aal2" : "aal1";
  } catch {
    return "aal1";
  }
}

async function getAuthenticatedUser(req) {
  const authorization = String(req.headers.authorization || "");
  const token = authorization.match(/^Bearer\s+([A-Za-z0-9._~-]{20,4096})$/i)?.[1];
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !supabaseUrl || !anonKey) return null;
  const response = await fetch(`${new URL(supabaseUrl).origin}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return null;
  const user = await response.json().catch(() => null);
  if (!user || typeof user.id !== "string" || typeof user.email !== "string") return null;
  return { id: user.id, email: user.email, aal: tokenAssuranceLevel(token) };
}

module.exports = {
  NOTIFICATION_WINDOW_MS,
  RESET_LIMIT,
  WINDOW_MS,
  assertVerifiedSenderDomain,
  createRecoveryLink,
  createSignupLink,
  getAuthenticatedUser,
  getEmailConfig,
  normalizedDomain,
  renderEmail,
  renderLoginCodeEmail,
  requestIp,
  sendResendEmail,
  tokenAssuranceLevel,
};

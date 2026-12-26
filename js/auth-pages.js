import { authRedirect, setSessionPersistence, supabase } from "./supabase-client.js";
import { recordSignIn } from "./security-events.js";
import { checkPasswordBreached } from "./password-safety.js";
import { safeNextPath } from "./auth-redirect.js";

const status = document.querySelector("[data-auth-status]");
const showStatus = (message, kind = "") => {
  if (!status) return;
  status.textContent = message;
  status.dataset.kind = kind;
  status.hidden = !message;
};

const setBusy = (form, busy, label) => {
  form.dataset.busy = String(busy);
  const button = form.querySelector('button[type="submit"]');
  if (!button) return;
  if (busy) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = label;
  } else if (button.dataset.originalLabel) {
    button.textContent = button.dataset.originalLabel;
  }
  button.disabled = busy || form.dataset.expired === "true";
};

function normalizeKenyanPhone(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input || !/^[+0-9()\s-]+$/.test(input)) return null;

  const compact = input.replace(/[()\s-]/g, "");
  const match = compact.match(/^(?:0|\+?254)([17]\d{8})$/);
  return match ? `+254${match[1]}` : null;
}

function authErrorMessage(error, context) {
  const code = error?.code || error?.name;
  const statusCode = error?.status;
  if (code === "weak_password") return "Choose a stronger password and try again.";
  if (code === "over_email_send_rate_limit" || statusCode === 429) return "Too many attempts. Please wait a little and try again.";
  if (code === "email_address_invalid") return "Enter a valid email address.";
  if (context === "login" && ["invalid_credentials", "user_not_found", "invalid_grant"].includes(code)) return "The email/phone or password is incorrect.";
  if (context === "login" && error?.fromServer && error.message) return error.message;
  if (context === "signup" && Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 600 && error.message && error.message !== "signup_unavailable") {
    return error.message;
  }
  return context === "login"
    ? "We couldn’t sign you in. Check your details and try again."
    : "We couldn’t complete that request. Please try again.";
}

async function handleSignUp(form) {
  const values = new FormData(form);
  const fullName = String(values.get("fullName") || "").trim();
  const phone = String(values.get("phone") || "").trim();
  const email = String(values.get("email") || "").trim().toLowerCase();
  const password = String(values.get("password") || "");
  const confirmPassword = String(values.get("confirmPassword") || "");
  const termsAccepted = values.get("terms") === "on";
  const normalizedPhone = normalizeKenyanPhone(phone);

  if (!normalizedPhone) {
    return showStatus("Enter a valid Kenyan phone number, such as 0712 345 678 or +254 712 345 678.", "error");
  }
  if (!form.reportValidity()) return;
  if (password !== confirmPassword) return showStatus("Your passwords do not match.", "error");
  if (password.length < 8) return showStatus("Use a password with at least 8 characters.", "error");

  setBusy(form, true, "Checking your password…");
  showStatus("");
  try {
    if (await checkPasswordBreached(password)) {
      return showStatus("That password has appeared in a known data breach. Choose a password you haven’t used on another site.", "error");
    }
    setBusy(form, true, "Creating your account…");
    const response = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        email,
        password,
        fullName,
        phone: normalizedPhone,
        terms: termsAccepted,
        redirectTo: authRedirect("/account"),
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || "signup_unavailable"), { status: response.status });
    showStatus(result.message || "If this address can be registered, you’ll receive a confirmation email. If you already have an account, sign in or reset your password.", "success");
    form.reset();
  } catch (error) {
    showStatus(authErrorMessage(error, "signup"), "error");
  } finally {
    setBusy(form, false);
  }
}

async function sendSecurityNotification(event) {
  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) return;
    const response = await fetch("/api/auth/notification", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ event }),
      credentials: "same-origin",
      keepalive: true,
    });
    if (!response.ok) console.error("[auth-email] notification request was not accepted", { event, status: response.status });
  } catch (error) {
    console.error("[auth-email] notification request failed", { event, name: error?.name || "unknown_error" });
  }
}

const loginForm = document.querySelector('[data-auth-form="login"]');
const loginCodeForm = document.querySelector('[data-auth-form="login-code"]');
const loginCodeStatus = document.querySelector("[data-login-code-status]");
const loginCodeExpiry = document.querySelector("[data-login-code-expiry]");
const loginCodeExpiryAlert = document.querySelector("[data-login-code-expiry-alert]");
const loginCodeSubmit = loginCodeForm?.querySelector('button[type="submit"]');
const loginCodeResend = document.querySelector("[data-login-code-resend]");
const DEFAULT_CODE_TTL_SECONDS = 600;
const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;
let loginCodeDeadline = 0;
let loginCodeExpiryTimer = null;
let resendDeadline = 0;
let resendCooldownTimer = null;
const loginTitle = document.querySelector("[data-login-title]");
const loginIntro = document.querySelector("[data-login-intro]");
const loginExtras = document.querySelectorAll("[data-login-extra]");
const originalLoginTitle = loginTitle?.textContent || "";
const originalLoginIntro = loginIntro?.textContent || "";
let pendingLogin = null;

function showLoginCodeStatus(message, kind = "") {
  if (!loginCodeStatus) return;
  loginCodeStatus.textContent = message;
  loginCodeStatus.dataset.kind = kind;
  loginCodeStatus.hidden = !message;
}

function formatTimeLeft(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function clearLoginCodeExpiryTimer() {
  if (loginCodeExpiryTimer) clearInterval(loginCodeExpiryTimer);
  loginCodeExpiryTimer = null;
}

function stopLoginCodeExpiry() {
  clearLoginCodeExpiryTimer();
  if (loginCodeExpiry) {
    loginCodeExpiry.hidden = true;
    loginCodeExpiry.textContent = "";
    delete loginCodeExpiry.dataset.kind;
  }
  if (loginCodeExpiryAlert) loginCodeExpiryAlert.textContent = "";
  if (loginCodeForm) delete loginCodeForm.dataset.expired;
}

function expireLoginCode(announce = true) {
  clearLoginCodeExpiryTimer();
  if (loginCodeExpiry) {
    loginCodeExpiry.hidden = false;
    loginCodeExpiry.dataset.kind = "expired";
    loginCodeExpiry.textContent = "Code expired. Send a new code to continue.";
  }
  if (loginCodeForm) loginCodeForm.dataset.expired = "true";
  if (loginCodeSubmit) {
    if (document.activeElement === loginCodeSubmit) loginCodeResend?.focus();
    loginCodeSubmit.disabled = true;
  }
  if (announce && loginCodeExpiryAlert) {
    loginCodeExpiryAlert.textContent = "Your confirmation code has expired. Send a new code to continue.";
  }
}

function renderLoginCodeExpiry() {
  const remaining = loginCodeDeadline - Date.now();
  if (remaining <= 0) {
    expireLoginCode();
    return;
  }
  if (!loginCodeExpiry) return;
  loginCodeExpiry.hidden = false;
  loginCodeExpiry.dataset.kind = "active";
  loginCodeExpiry.textContent = `Code expires in ${formatTimeLeft(remaining)}`;
}

function startLoginCodeExpiry(expiresInSeconds) {
  stopLoginCodeExpiry();
  const seconds = Number(expiresInSeconds);
  const ttl = Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_CODE_TTL_SECONDS;
  if (loginCodeSubmit) loginCodeSubmit.disabled = loginCodeForm?.dataset.busy === "true";
  loginCodeDeadline = Date.now() + ttl * 1000;
  renderLoginCodeExpiry();
  if (loginCodeDeadline > Date.now()) loginCodeExpiryTimer = setInterval(renderLoginCodeExpiry, 1000);
}

function clearResendCooldownTimer() {
  if (resendCooldownTimer) clearInterval(resendCooldownTimer);
  resendCooldownTimer = null;
}

function renderResendCooldown() {
  if (!loginCodeResend) return;
  const remaining = resendDeadline - Date.now();
  if (remaining <= 0) {
    clearResendCooldownTimer();
    resendDeadline = 0;
    loginCodeResend.disabled = false;
    loginCodeResend.textContent = "Send a new code";
    return;
  }
  loginCodeResend.disabled = true;
  loginCodeResend.textContent = `Resend in ${formatTimeLeft(remaining)}`;
}

function startResendCooldown(seconds) {
  clearResendCooldownTimer();
  const value = Number(seconds);
  const ttl = Number.isFinite(value) && value > 0 ? value : DEFAULT_RESEND_COOLDOWN_SECONDS;
  resendDeadline = Date.now() + ttl * 1000;
  renderResendCooldown();
  if (resendDeadline > Date.now()) resendCooldownTimer = setInterval(renderResendCooldown, 1000);
}

function stopResendCooldown() {
  clearResendCooldownTimer();
  resendDeadline = 0;
  if (!loginCodeResend) return;
  loginCodeResend.disabled = false;
  loginCodeResend.textContent = "Send a new code";
}

async function postLoginCode(payload) {
  const response = await fetch("/api/auth/login-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(result.error || "login_code_unavailable"), {
      status: response.status,
      fromServer: true,
      reason: result.code,
      retryAfterSeconds: result.retryAfterSeconds,
    });
  }
  return result;
}

function showLoginCodeStep(pending, message, expiresInSeconds, resendInSeconds) {
  pendingLogin = pending;
  if (loginForm) loginForm.hidden = true;
  if (loginCodeForm) {
    loginCodeForm.hidden = false;
    loginCodeForm.reset();
  }
  if (loginTitle) loginTitle.textContent = "Confirm it’s you";
  if (loginIntro) loginIntro.textContent = message;
  loginExtras.forEach((element) => { element.hidden = true; });
  showStatus("");
  showLoginCodeStatus("");
  startLoginCodeExpiry(expiresInSeconds);
  startResendCooldown(resendInSeconds);
  loginCodeForm?.querySelector('input[name="code"]')?.focus();
}

function showLoginForm() {
  stopLoginCodeExpiry();
  stopResendCooldown();
  pendingLogin = null;
  if (loginCodeForm) loginCodeForm.hidden = true;
  if (loginForm) loginForm.hidden = false;
  if (loginTitle) loginTitle.textContent = originalLoginTitle;
  if (loginIntro) loginIntro.textContent = originalLoginIntro;
  loginExtras.forEach((element) => { element.hidden = false; });
  showLoginCodeStatus("");
  showStatus("");
  loginForm?.querySelector('input[name="identifier"]')?.focus();
}

async function handleLogin(form) {
  const values = new FormData(form);
  const identifier = String(values.get("identifier") || "").trim();
  const password = String(values.get("password") || "");
  const remember = values.get("remember") === "on";

  setBusy(form, true, "Checking your details…");
  showStatus("");
  try {
    const result = await postLoginCode({ action: "request", identifier, password });
    showLoginCodeStep(
      { identifier, password, remember },
      result.message || "We sent a 5-digit confirmation code to your email. Enter it below to finish signing in.",
      result.expiresInSeconds,
      result.resendInSeconds
    );
  } catch (error) {
    showStatus(authErrorMessage(error, "login"), "error");
  } finally {
    setBusy(form, false);
  }
}

async function handleLoginCode(form) {
  if (!pendingLogin) {
    showLoginForm();
    showStatus("Your sign-in restarted. Enter your details again to continue.", "error");
    return;
  }
  const code = String(new FormData(form).get("code") || "").replace(/\D/g, "");
  if (!/^\d{5}$/.test(code)) {
    showLoginCodeStatus("Enter the 5-digit code from your email.", "error");
    form.querySelector('input[name="code"]')?.focus();
    return;
  }

  setBusy(form, true, "Confirming your sign-in…");
  showLoginCodeStatus("");
  try {
    const result = await postLoginCode({ action: "verify", identifier: pendingLogin.identifier, code });
    setSessionPersistence(pendingLogin.remember);
    const { data, error } = await supabase.auth.verifyOtp({
      type: result.type || "magiclink",
      token_hash: result.tokenHash,
    });
    if (error) throw error;
    const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
    if (data?.user) await recordSignIn(data.user);
    pendingLogin = null;
    window.location.assign(next);
  } catch (error) {
    if (error?.reason === "expired" || Number(error?.status) === 410) {
      expireLoginCode(false);
      showLoginCodeStatus(error?.fromServer && error.message
        ? error.message
        : "That code has expired. Send a new code to continue.", "error");
      return;
    }
    showLoginCodeStatus(error?.fromServer && error.message
      ? error.message
      : "We couldn’t finish signing you in. Send a new code and try again.", "error");
  } finally {
    setBusy(form, false);
  }
}

async function handleResendLoginCode() {
  const button = loginCodeResend;
  if (!pendingLogin || !button || button.disabled) return;
  clearResendCooldownTimer();
  button.disabled = true;
  button.textContent = "Sending a new code…";
  showLoginCodeStatus("");
  try {
    const result = await postLoginCode({
      action: "request",
      identifier: pendingLogin.identifier,
      password: pendingLogin.password,
    });
    if (loginCodeForm) loginCodeForm.reset();
    if (loginIntro && result.message) loginIntro.textContent = result.message;
    startLoginCodeExpiry(result.expiresInSeconds);
    startResendCooldown(result.resendInSeconds);
    showLoginCodeStatus(result.message || "We sent a new 5-digit confirmation code to your email.", "success");
    loginCodeForm?.querySelector('input[name="code"]')?.focus();
  } catch (error) {
    const statusCode = Number(error?.status);
    if (error?.reason === "resend_cooldown") {
      startResendCooldown(error.retryAfterSeconds);
      showLoginCodeStatus(error.message || "Please wait a moment before requesting a new code.", "error");
    } else {
      showLoginCodeStatus(
        statusCode === 429
          ? "Too many codes requested. Please wait a little and try again."
          : error?.fromServer && error.message && statusCode < 500
            ? error.message
            : "We couldn’t send a new code right now. Please try again in a moment.",
        "error"
      );
    }
  } finally {
    renderResendCooldown();
  }
}

async function handleForgotPassword(form) {
  const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
  setBusy(form, true, "Sending instructions…");
  showStatus("");
  try {
    const response = await fetch("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ email, redirectTo: authRedirect("/reset-password") }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || "reset_unavailable"), { status: response.status });
    showStatus(result.message || "If an account matches that email, password reset instructions will arrive shortly.", "success");
    form.reset();
  } catch (error) {
    const statusCode = Number(error.status);
    const rejected = statusCode >= 400 && statusCode < 500;
    showStatus(statusCode === 429
      ? "Too many attempts. Please wait a little and try again."
      : rejected
        ? error.message && error.message !== "reset_unavailable"
          ? error.message
          : "Enter a valid email address and request a new reset link."
        : "Password reset is temporarily unavailable. Please try again later.", "error");
  } finally {
    setBusy(form, false);
  }
}

async function acceptRecoveryLink() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const accessToken = hash.get("access_token");
  const refreshToken = hash.get("refresh_token");
  if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error) throw error;
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("recovery_session_missing");
}

async function handleResetPassword(form) {
  const values = new FormData(form);
  const password = String(values.get("password") || "");
  const confirmPassword = String(values.get("confirmPassword") || "");
  if (password !== confirmPassword) return showStatus("Your passwords do not match.", "error");
  if (password.length < 8) return showStatus("Use a password with at least 8 characters.", "error");

  setBusy(form, true, "Checking your password…");
  showStatus("");
  try {
    if (await checkPasswordBreached(password)) {
      return showStatus("That password has appeared in a known data breach. Choose a password you haven’t used on another site.", "error");
    }
    setBusy(form, true, "Saving password…");
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    await sendSecurityNotification("password-changed");
    showStatus("Your password has been updated. You can now sign in.", "success");
    form.reset();
  } catch (error) {
    showStatus(error.message === "recovery_session_missing"
      ? "This reset link has expired or was already used. Request a new one to continue."
      : authErrorMessage(error, "reset"), "error");
  } finally {
    setBusy(form, false);
  }
}

async function handleCallback() {
  const params = new URLSearchParams(window.location.search);
  const next = safeNextPath(params.get("next"));
  try {
    const code = params.get("code");
    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) throw error;
    } else {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const accessToken = hash.get("access_token");
      const refreshToken = hash.get("refresh_token");
      if (accessToken && refreshToken) {
        const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        if (error) throw error;
      }
    }
    window.location.replace(next);
  } catch {
    showStatus("That confirmation link could not be used. Request a fresh link and try again.", "error");
  }
}

document.querySelectorAll("[data-auth-form]").forEach((form) => {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (form.dataset.busy === "true") return;
    const action = form.dataset.authForm;
    if (action === "signup") void handleSignUp(form);
    if (action === "login") void handleLogin(form);
    if (action === "login-code") void handleLoginCode(form);
    if (action === "forgot") void handleForgotPassword(form);
    if (action === "reset") void handleResetPassword(form);
  });
});

document.querySelector("[data-login-code-cancel]")?.addEventListener("click", () => showLoginForm());
document.querySelector("[data-login-code-resend]")?.addEventListener("click", () => { void handleResendLoginCode(); });

const loginCodeInput = loginCodeForm?.querySelector('input[name="code"]');
loginCodeInput?.addEventListener("input", () => {
  loginCodeInput.value = loginCodeInput.value.replace(/\D/g, "").slice(0, 5);
});

document.querySelector("[data-passkey-login]")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const form = button.closest("form");
  setSessionPersistence(!form || new FormData(form).get("remember") === "on");
  button.disabled = true;
  button.textContent = "Waiting for your device…";
  showStatus("");
  try {
    const { data, error } = await supabase.auth.signInWithPasskey();
    if (error) throw error;
    if (data?.user) await recordSignIn(data.user);
    window.location.assign(safeNextPath(new URLSearchParams(window.location.search).get("next")));
  } catch (error) {
    showStatus(error?.name === "NotAllowedError"
      ? "Passkey sign-in was cancelled or unavailable. Try again or use your password."
      : "Passkey sign-in is unavailable for this account or device. Try your password instead.", "error");
  } finally {
    button.disabled = false;
    button.textContent = "Sign in with a passkey";
  }
});

document.querySelectorAll("[data-toggle-password]").forEach((button) => {
  button.addEventListener("click", () => {
    const input = document.getElementById(button.getAttribute("aria-controls"));
    if (!input) return;
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    button.setAttribute("aria-pressed", String(visible));
    button.textContent = visible ? "Hide" : "Show";
  });
});

if (document.body.dataset.authPage === "reset") {
  void acceptRecoveryLink().catch(() => {
    const form = document.querySelector('[data-auth-form="reset"]');
    if (form) form.hidden = true;
    showStatus("This reset link has expired or was already used. Request a new one to continue.", "error");
  });
}

if (document.body.dataset.authPage === "callback") {
  void handleCallback();
}

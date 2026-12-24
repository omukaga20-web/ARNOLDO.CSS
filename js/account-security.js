import { supabase } from "./supabase-client.js";
import { recordSecurityEvent, sendSecurityNotification } from "./security-events.js";

const EVENT_LABELS = {
  signed_in: "Signed in",
  passkey_added: "Passkey added",
  passkey_removed: "Passkey removed",
  password_changed: "Password changed",
  two_factor_enabled: "Two-factor authentication turned on",
  two_factor_disabled: "Two-factor authentication turned off",
  devices_signed_out: "Other devices signed out",
  email_change_requested: "Email change requested",
};

const formatWhen = (value) => new Intl.DateTimeFormat("en-KE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const normalizeCode = (value) => String(value || "").replace(/\D/g, "").slice(0, 6);

function passkeyRowsFrom(result) {
  const candidates = result?.data?.passkeys ?? result?.data ?? result?.passkeys ?? result;
  return Array.isArray(candidates) ? candidates : [];
}

function mfaErrorMessage(error, fallback) {
  const message = String(error?.message || "").toLowerCase();
  if (message.includes("invalid") || message.includes("code")) return "That code didn’t work. Enter a fresh code from your authenticator app and try again.";
  if (message.includes("expired")) return "That code expired. Enter a new code from your authenticator app.";
  return fallback;
}

export function initSecurityCenter({ user, showStatus, escapeText, onSessionChange }) {
  const securityStatus = document.querySelector("[data-security-status]");
  const statusList = document.querySelector("[data-security-status-list]");
  const mfaPanel = document.querySelector("[data-mfa-panel]");
  const mfaBadge = document.querySelector("[data-mfa-badge]");
  const passkeyBadge = document.querySelector("[data-passkey-badge]");
  const activityList = document.querySelector("[data-security-activity]");
  const signOutOthers = document.querySelector("[data-signout-others]");

  let verifiedTotp = null;
  let pendingEnrollmentId = null;
  let passkeys = [];

  const setLocalStatus = (message, kind = "") => {
    if (securityStatus) {
      securityStatus.textContent = message;
      securityStatus.dataset.kind = kind;
      securityStatus.hidden = !message;
    } else if (showStatus) {
      showStatus(message, kind);
    }
  };

  const clearLocalStatus = () => setLocalStatus("", "");

  async function verifyFactor(factorId, code) {
    if (!factorId) throw new Error("missing_factor");
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
    if (challengeError) throw challengeError;
    const { error: verifyError } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
    if (verifyError) throw verifyError;
  }

  async function loadActivity() {
    try {
      const { data, error } = await supabase
        .from("customer_security_events")
        .select("event,device_label,created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return Array.isArray(data) ? data : [];
    } catch {
      return null;
    }
  }

  function renderActivity(activity) {
    if (!activityList) return;
    if (activity === null) {
      activityList.innerHTML = '<li class="empty-state">Security activity could not be loaded. Refresh the page to try again.</li>';
      return;
    }
    activityList.innerHTML = activity.length ? activity.map((item) => `<li class="security-activity-row"><span><strong>${escapeText(EVENT_LABELS[item.event] || "Security update")}</strong>${item.device_label ? `<small>${escapeText(item.device_label)}</small>` : ""}</span><time datetime="${escapeText(item.created_at)}">${escapeText(formatWhen(item.created_at))}</time></li>`).join("") : '<li class="empty-state">No security activity yet. Changes to your sign-in and security settings will appear here.</li>';
  }

  function renderStatusList(activity) {
    if (!statusList) return;
    const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
    const providers = Array.isArray(user.app_metadata?.providers) ? user.app_metadata.providers : null;
    const hasPassword = providers ? providers.includes("email") : true;
    const lastSignIn = (activity || []).find((item) => item.event === "signed_in");
    const rows = [
      { title: "Email address", detail: user.email || "", pill: emailVerified ? "Verified" : "Not verified", tone: emailVerified ? "status-completed" : "status-pending" },
      { title: "Password", detail: hasPassword ? "Used to sign in with your email" : "No password on this account", pill: hasPassword ? "Set" : "Not set", tone: hasPassword ? "status-completed" : "status-neutral" },
      { title: "Two-factor authentication", detail: verifiedTotp ? "Authenticator app" : "Not set up yet", pill: verifiedTotp ? "On" : "Off", tone: verifiedTotp ? "status-completed" : "status-pending" },
      { title: "Passkeys", detail: passkeys.length ? passkeys.map((key) => escapeText(key.name ?? key.friendly_name ?? key.friendlyName ?? "Passkey")).join(", ") : "None registered", pill: String(passkeys.length), tone: "status-neutral" },
      { title: "Last sign-in", detail: lastSignIn ? `${formatWhen(lastSignIn.created_at)}${lastSignIn.device_label ? ` · ${lastSignIn.device_label}` : ""}` : "No recorded sign-ins yet", pill: "", tone: "" },
    ];
    statusList.innerHTML = rows.map((row) => `<li class="security-status-row"><span><strong>${escapeText(row.title)}</strong><small>${escapeText(row.detail)}</small></span>${row.pill ? `<span class="status-pill ${row.tone}">${escapeText(row.pill)}</span>` : ""}</li>`).join("");
  }

  function renderEnrollment(totp) {
    mfaPanel.innerHTML = `<form class="mfa-form" data-mfa-enroll-form><p class="field-hint">Scan this code with Google Authenticator, Authy, 1Password or any authenticator app.</p><img class="mfa-qr" data-mfa-qr alt="QR code for adding FAIDI STORES to an authenticator app" width="176" height="176"><p class="field-hint">Can’t scan it? Type this setup key into the app instead:</p><code class="mfa-secret" data-mfa-secret></code><label for="mfa-enroll-code">6-digit code from the app</label><input id="mfa-enroll-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><div class="mfa-actions"><button class="auth-submit" type="submit">Verify and turn on</button><button class="text-button" type="button" data-mfa-cancel>Cancel</button></div></form>`;
    const image = mfaPanel.querySelector("[data-mfa-qr]");
    if (image && typeof totp?.qr_code === "string" && totp.qr_code.startsWith("data:image/")) {
      image.src = totp.qr_code;
    } else if (image) {
      image.hidden = true;
    }
    const secret = mfaPanel.querySelector("[data-mfa-secret]");
    if (secret) secret.textContent = String(totp?.secret || "");

    const form = mfaPanel.querySelector("[data-mfa-enroll-form]");
    form.querySelector("[data-mfa-cancel]").addEventListener("click", async () => {
      const factorId = pendingEnrollmentId;
      pendingEnrollmentId = null;
      clearLocalStatus();
      if (factorId) await supabase.auth.mfa.unenroll({ factorId }).catch(() => {});
      renderMfa();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      const code = normalizeCode(new FormData(form).get("code"));
      if (code.length !== 6) return setLocalStatus("Enter the 6-digit code shown in your authenticator app.", "error");
      button.disabled = true;
      clearLocalStatus();
      try {
        await verifyFactor(pendingEnrollmentId, code);
        pendingEnrollmentId = null;
        await recordSecurityEvent("two_factor_enabled");
        void sendSecurityNotification("mfa-enabled");
        setLocalStatus("Two-factor authentication is on. You’ll be asked for a code the next time you sign in with your password.", "success");
        await refresh();
      } catch (error) {
        setLocalStatus(mfaErrorMessage(error, "We couldn’t turn on two-factor authentication. Try again."), "error");
        button.disabled = false;
      }
    });
    mfaPanel.querySelector("#mfa-enroll-code")?.focus();
  }

  function renderMfa() {
    if (!mfaPanel) return;
    if (verifiedTotp) {
      if (mfaBadge) {
        mfaBadge.textContent = "On";
        mfaBadge.className = "default-badge";
      }
      mfaPanel.innerHTML = `<p class="mfa-state">Two-factor authentication is on. You’ll be asked for a code from your authenticator app when you sign in with your password.</p><form class="mfa-form" data-mfa-disable-form><label for="mfa-disable-code">Enter a current code to turn it off</label><input id="mfa-disable-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><div class="mfa-actions"><button class="small-outline-button" type="submit">Turn off two-factor authentication</button></div></form>`;
      const form = mfaPanel.querySelector("[data-mfa-disable-form]");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]");
        const code = normalizeCode(new FormData(form).get("code"));
        if (code.length !== 6) return setLocalStatus("Enter the 6-digit code shown in your authenticator app.", "error");
        button.disabled = true;
        clearLocalStatus();
        try {
          await verifyFactor(verifiedTotp.id, code);
          const { error } = await supabase.auth.mfa.unenroll({ factorId: verifiedTotp.id });
          if (error) throw error;
          await recordSecurityEvent("two_factor_disabled");
          void sendSecurityNotification("mfa-disabled");
          setLocalStatus("Two-factor authentication was turned off.", "success");
          await refresh();
          if (onSessionChange) onSessionChange();
        } catch (error) {
          setLocalStatus(mfaErrorMessage(error, "We couldn’t turn off two-factor authentication. Try again."), "error");
          button.disabled = false;
        }
      });
      return;
    }
    if (mfaBadge) {
      mfaBadge.textContent = "Off";
      mfaBadge.className = "default-badge badge-muted";
    }
    mfaPanel.innerHTML = '<button class="text-button passkey-action" type="button" data-mfa-enroll>Set up two-factor authentication</button>';
    mfaPanel.querySelector("[data-mfa-enroll]").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = "Preparing setup…";
      clearLocalStatus();
      try {
        const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
        if (factorsError) throw factorsError;
        for (const factor of factors?.all || []) {
          if (factor.factor_type === "totp" && factor.status !== "verified") {
            await supabase.auth.mfa.unenroll({ factorId: factor.id });
          }
        }
        const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "FAIDI STORES" });
        if (error) throw error;
        pendingEnrollmentId = data.id;
        renderEnrollment(data.totp);
      } catch {
        setLocalStatus("Two-factor authentication could not be started right now. Try again.", "error");
        renderMfa();
      }
    });
  }

  async function refresh() {
    let factors = { totp: [], all: [] };
    try {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (!error && data) factors = data;
    } catch {
      factors = { totp: [], all: [] };
    }
    verifiedTotp = (factors.totp || []).find((factor) => factor.status === "verified") || null;

    try {
      if (typeof supabase.auth.passkey?.list === "function") {
        const { data, error } = await supabase.auth.passkey.list();
        passkeys = error ? [] : passkeyRowsFrom(data);
      } else {
        passkeys = [];
      }
    } catch {
      passkeys = [];
    }
    if (passkeyBadge) passkeyBadge.textContent = String(passkeys.length);

    const activity = await loadActivity();
    renderMfa();
    renderStatusList(activity);
    renderActivity(activity);
  }

  signOutOthers?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!window.confirm("Sign out of all other devices? Phones, tablets and computers you are not using now will need to sign in again.")) return;
    button.disabled = true;
    clearLocalStatus();
    try {
      const { error } = await supabase.auth.signOut({ scope: "others" });
      if (error) throw error;
      await recordSecurityEvent("devices_signed_out");
      setLocalStatus("All other devices have been signed out.", "success");
      await refresh();
    } catch {
      setLocalStatus("We couldn’t sign out your other devices right now. Try again.", "error");
    } finally {
      button.disabled = false;
    }
  });

  return { refresh };
}

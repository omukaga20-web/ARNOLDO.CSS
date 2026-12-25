import { supabase } from "./supabase-client.js";

const normalizeCode = (value) => String(value || "").replace(/\D/g, "").slice(0, 6);
const errorText = (error, fallback) => {
  const message = String(error?.message || "").toLowerCase();
  if (message.includes("invalid") || message.includes("code")) return "That code didn’t work. Enter a fresh 6-digit code from your authenticator app.";
  if (message.includes("expired")) return "That code expired. Enter a new code from your authenticator app.";
  return fallback;
};

async function verifyCode(factorId, code) {
  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
  if (challengeError) throw challengeError;
  const { error: verifyError } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
  if (verifyError) throw verifyError;
}

export function showAdminMfaGate(hasVerifiedFactor) {
  const gate = document.querySelector("[data-mfa-gate]");
  if (!gate) return Promise.reject(new Error("mfa_gate_missing"));
  const copy = gate.querySelector("[data-mfa-gate-copy]");
  const statusLine = gate.querySelector("[data-mfa-gate-status]");
  const body = gate.querySelector("[data-mfa-gate-body]");

  const setStatus = (message, kind = "") => {
    statusLine.textContent = message;
    statusLine.dataset.kind = kind;
    statusLine.hidden = !message;
  };

  gate.hidden = false;
  document.body.classList.add("admin-mfa-locked");

  gate.querySelector("[data-mfa-gate-signout]")?.addEventListener("click", async () => {
    await supabase.auth.signOut();
    window.location.assign("/login?next=%2Fadmin");
  });

  return new Promise((resolve) => {
    const finish = () => {
      gate.hidden = true;
      document.body.classList.remove("admin-mfa-locked");
      resolve(true);
    };

    const mountCodeForm = (factorId, submitLabel, onVerified) => {
      body.innerHTML = `<form class="admin-mfa-form" data-mfa-gate-form><label for="mfa-gate-code">6-digit code from your authenticator app</label><input id="mfa-gate-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button class="admin-button" type="submit">${submitLabel}</button></form>`;
      const form = body.querySelector("[data-mfa-gate-form]");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]");
        const code = normalizeCode(new FormData(form).get("code"));
        if (code.length !== 6) return setStatus("Enter the 6-digit code from your authenticator app.", "error");
        button.disabled = true;
        setStatus("");
        try {
          await onVerified(code);
          window.location.reload();
        } catch (error) {
          setStatus(errorText(error, "Verification failed. Try again."), "error");
          button.disabled = false;
        }
      });
      body.querySelector("#mfa-gate-code")?.focus();
    };

    if (hasVerifiedFactor) {
      if (copy) copy.textContent = "Administrator tools need a second sign-in step. Enter the 6-digit code from your authenticator app to continue.";
      supabase.auth.mfa.listFactors().then(({ data }) => {
        const factor = (data?.totp || []).find((item) => item.status === "verified");
        if (!factor) return showEnrollment();
        mountCodeForm(factor.id, "Verify and continue", async (code) => {
          await verifyCode(factor.id, code);
          finish();
        });
      }).catch(() => setStatus("Two-step verification could not be checked right now. Reload the page to try again.", "error"));
      return;
    }

    showEnrollment();

    async function showEnrollment() {
      if (copy) copy.textContent = "Administrator tools require two-step verification. Set up an authenticator app now to protect customer data, orders and support conversations.";
      setStatus("Preparing your setup code…");
      try {
        const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
        if (factorsError) throw factorsError;
        const existing = (factors?.totp || []).find((item) => item.status === "verified");
        if (existing) {
          setStatus("");
          mountCodeForm(existing.id, "Verify and continue", async (code) => {
            await verifyCode(existing.id, code);
            finish();
          });
          return;
        }
        for (const factor of factors?.all || []) {
          if (factor.factor_type === "totp" && factor.status !== "verified") {
            await supabase.auth.mfa.unenroll({ factorId: factor.id });
          }
        }
        const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "FAIDI STORES admin" });
        if (error) throw error;
        const enrollmentId = data.id;
        const totp = data.totp || {};
        setStatus("");
        body.innerHTML = `<div class="admin-mfa-enroll"><p class="admin-mfa-hint">Scan this code with Google Authenticator, Authy, 1Password or any authenticator app.</p><img class="admin-mfa-qr" data-mfa-gate-qr alt="QR code for adding FAIDI STORES admin to an authenticator app" width="176" height="176"><p class="admin-mfa-hint">Can’t scan it? Type this setup key into the app:</p><code class="admin-mfa-secret" data-mfa-gate-secret></code></div><form class="admin-mfa-form" data-mfa-gate-form><label for="mfa-gate-code">6-digit code from the app</label><input id="mfa-gate-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button class="admin-button" type="submit">Verify and turn on</button></form>`;
        const image = body.querySelector("[data-mfa-gate-qr]");
        if (image && typeof totp.qr_code === "string" && totp.qr_code.startsWith("data:image/")) image.src = totp.qr_code;
        else if (image) image.hidden = true;
        const secret = body.querySelector("[data-mfa-gate-secret]");
        if (secret) secret.textContent = String(totp.secret || "");
        const form = body.querySelector("[data-mfa-gate-form]");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const button = form.querySelector("button[type=submit]");
          const code = normalizeCode(new FormData(form).get("code"));
          if (code.length !== 6) return setStatus("Enter the 6-digit code from your authenticator app.", "error");
          button.disabled = true;
          setStatus("");
          try {
            await verifyCode(enrollmentId, code);
            window.location.reload();
          } catch (error) {
            setStatus(errorText(error, "We couldn’t turn on two-step verification. Try again."), "error");
            button.disabled = false;
          }
        });
        body.querySelector("#mfa-gate-code")?.focus();
      } catch (error) {
        const message = String(error?.message || "").toLowerCase();
        setStatus(message.includes("totp") || message.includes("mfa")
          ? "Two-step verification is not enabled for this project yet. Ask the store owner to enable TOTP in Supabase Auth settings."
          : "We couldn’t prepare two-step verification. Reload the page to try again.", "error");
      }
    }
  });
}

export async function ensureAdminMfa() {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw new Error("Administrator access is required.");
  if (data?.currentLevel === "aal2") return true;
  showAdminMfaGate(data?.nextLevel === "aal2");
  return false;
}

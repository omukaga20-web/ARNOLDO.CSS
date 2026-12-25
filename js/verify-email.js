import { supabase } from "./supabase-client.js";

const status = document.querySelector("[data-auth-status]");
const message = document.querySelector("[data-verify-message]");
const resendButton = document.querySelector("[data-verify-resend]");
const signOutButton = document.querySelector("[data-verify-signout]");

const showStatus = (text, kind = "") => {
  status.textContent = text;
  status.dataset.kind = kind;
  status.hidden = !text;
};

function safeNextPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/account";
  return value;
}

async function initialize() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.user) {
    window.location.replace(`/login?next=${encodeURIComponent("/verify-email")}`);
    return;
  }
  if (session.user.email_confirmed_at) {
    window.location.replace(safeNextPath(new URLSearchParams(window.location.search).get("next")));
    return;
  }
  if (message && session.user.email) {
    message.textContent = `We sent a confirmation link to ${session.user.email}. Open it to activate your account, then come back here.`;
  }
}

resendButton?.addEventListener("click", async () => {
  resendButton.disabled = true;
  const originalText = resendButton.textContent;
  resendButton.textContent = "Sending…";
  showStatus("");
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      window.location.replace(`/login?next=${encodeURIComponent("/verify-email")}`);
      return;
    }
    const response = await fetch("/api/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      credentials: "same-origin",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      showStatus(response.status === 429
        ? "Too many email requests. Please wait a little before requesting another link."
        : result.error || "We couldn’t send the email right now. Try again in a moment.", "error");
      return;
    }
    showStatus("A fresh confirmation link is on its way. Check your inbox and spam folder.", "success");
  } catch {
    showStatus("We couldn’t send the email right now. Check your connection and try again.", "error");
  } finally {
    resendButton.disabled = false;
    resendButton.textContent = originalText;
  }
});

signOutButton?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  window.location.assign("/login");
});

void initialize();

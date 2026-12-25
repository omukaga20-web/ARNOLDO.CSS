import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SESSION_MODE_KEY = "faidi-session-mode";
const TAB_ONLY_MODE = "tab";

function isTabOnlySession() {
  return sessionStorage.getItem(SESSION_MODE_KEY) === TAB_ONLY_MODE;
}

// Routes auth tokens to localStorage when "Keep me signed in" is on,
// and to sessionStorage so they end with the browser tab when it is off.
const authStorage = {
  getItem(key) {
    return isTabOnlySession() ? sessionStorage.getItem(key) : localStorage.getItem(key);
  },
  setItem(key, value) {
    if (isTabOnlySession()) {
      localStorage.removeItem(key);
      sessionStorage.setItem(key, value);
      return;
    }
    sessionStorage.removeItem(key);
    localStorage.setItem(key, value);
  },
  removeItem(key) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  },
};

export function setSessionPersistence(remember) {
  if (remember) {
    sessionStorage.removeItem(SESSION_MODE_KEY);
    return;
  }
  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const key = localStorage.key(index);
    if (key && key.startsWith("sb-") && key.includes("-auth-token")) localStorage.removeItem(key);
  }
  sessionStorage.setItem(SESSION_MODE_KEY, TAB_ONLY_MODE);
}

const configResponse = await fetch("/api/auth/config", { cache: "no-store" });
if (!configResponse.ok) {
  throw new Error("Customer accounts are temporarily unavailable.");
}

export const authConfig = await configResponse.json();
export const supabase = createClient(authConfig.url, authConfig.anonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    enablePasskey: true,
    storage: authStorage,
  },
});

export function authRedirect(nextPath) {
  const callback = new URL(
    authConfig.devRedirectUrl || "/auth/callback",
    window.location.origin,
  );
  callback.searchParams.set("next", nextPath);
  return callback.toString();
}

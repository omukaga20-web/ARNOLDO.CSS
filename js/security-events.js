import { supabase } from "./supabase-client.js";

export function describeDevice() {
  const userAgent = navigator.userAgent || "";
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /OPR\//.test(userAgent) ? "Opera"
      : /Chrome\//.test(userAgent) ? "Chrome"
        : /Firefox\//.test(userAgent) ? "Firefox"
          : /Safari\//.test(userAgent) ? "Safari"
            : "Browser";
  const system = /Windows/.test(userAgent) ? "Windows"
    : /Android/.test(userAgent) ? "Android"
      : /iPhone|iPad|iPod/.test(userAgent) ? "iOS"
        : /Mac OS X/.test(userAgent) ? "macOS"
          : /Linux/.test(userAgent) ? "Linux"
            : "Unknown device";
  return `${browser} on ${system}`;
}

export async function recordSecurityEvent(event, deviceLabel = "") {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return false;
    const { error } = await supabase.from("customer_security_events").insert({
      user_id: user.id,
      event,
      device_label: String(deviceLabel).slice(0, 120),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function sendSecurityNotification(event) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return false;
    const response = await fetch("/api/auth/notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ event }),
      credentials: "same-origin",
      keepalive: true,
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function recordSignIn(user) {
  if (!user?.id) return;
  const deviceLabel = describeDevice();
  let knownDevice = false;
  try {
    const { data: prior } = await supabase
      .from("customer_security_events")
      .select("id")
      .eq("user_id", user.id)
      .eq("event", "signed_in")
      .eq("device_label", deviceLabel)
      .limit(1);
    knownDevice = Array.isArray(prior) && prior.length > 0;
  } catch {
    knownDevice = false;
  }
  try {
    await supabase.from("customer_security_events").insert({
      user_id: user.id,
      event: "signed_in",
      device_label: deviceLabel,
    });
  } catch {
    // Sign-in tracking must never block a customer from reaching their account.
  }
  void sendSecurityNotification(knownDevice ? "login-security" : "new-device");
}

const RANGE_URL = "https://api.pwnedpasswords.com/range/";

export function pwnedSuffixMatches(rangeBody, suffix) {
  const target = String(suffix || "").toUpperCase();
  if (!target) return false;
  return String(rangeBody || "")
    .split(/\r?\n/)
    .some((line) => line.split(":")[0].trim().toUpperCase() === target);
}

async function sha1Hex(value) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export async function checkPasswordBreached(password) {
  if (!password || typeof crypto?.subtle?.digest !== "function") return false;
  try {
    const hash = await sha1Hex(password);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    let body = "";
    try {
      const response = await fetch(`${RANGE_URL}${prefix}`, {
        headers: { "Add-Padding": "true" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) return false;
      body = await response.text();
    } finally {
      clearTimeout(timer);
    }
    return pwnedSuffixMatches(body, suffix);
  } catch {
    return false;
  }
}

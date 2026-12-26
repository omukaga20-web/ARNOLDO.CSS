const { createHmac, randomInt, timingSafeEqual } = require("node:crypto");
const { sql } = require("drizzle-orm");

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

function getSecret() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("login_verification_secret_missing");
  return secret;
}

function hmac(value) {
  return createHmac("sha256", getSecret()).update(String(value)).digest("hex");
}

function normalizeIdentifier(identifier) {
  const value = String(identifier || "").trim();
  return value.includes("@") ? value.toLowerCase() : value.replace(/[()\s-]/g, "");
}

function identifierHash(identifier) {
  return hmac(`login-identifier:${normalizeIdentifier(identifier)}`);
}

function codeHash(userId, code) {
  return hmac(`login-code:${userId}:${code}`);
}

function generateLoginCode() {
  return String(randomInt(0, 100000)).padStart(5, "0");
}

function maskEmail(email) {
  const [local = "", domain = ""] = String(email || "").split("@");
  if (!local || !domain) return "";
  return `${local.slice(0, 1)}***@${domain}`;
}

function supabaseSettings() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error("supabase_auth_not_configured");
  const baseUrl = new URL(url);
  if (baseUrl.protocol !== "https:" && baseUrl.hostname !== "localhost") {
    throw new Error("supabase_url_must_use_https");
  }
  return { origin: baseUrl.origin, anonKey, serviceKey };
}

function getDb() {
  return require("./db").db;
}

// Checks email/phone + password against Supabase and discards the session it
// returns: no customer session exists until the emailed code is confirmed.
async function verifyPasswordCredentials(identifier, password) {
  const { origin, anonKey } = supabaseSettings();
  if (!anonKey) throw new Error("supabase_auth_not_configured");
  const normalized = normalizeIdentifier(identifier);
  const payload = normalized.includes("@")
    ? { email: normalized, password }
    : { phone: String(identifier || "").trim(), password };

  const response = await fetch(`${origin}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    if (response.status === 429) {
      const error = new Error("supabase_auth_rate_limited");
      error.statusCode = 429;
      throw error;
    }
    if (response.status >= 400 && response.status < 500) return null;
    const error = new Error("supabase_password_check_failed");
    error.statusCode = response.status;
    throw error;
  }
  const result = await response.json().catch(() => null);
  const user = result?.user;
  if (!user || typeof user.id !== "string") return null;
  return {
    id: user.id,
    email: typeof user.email === "string" ? user.email.trim().toLowerCase() : "",
  };
}

async function createLoginChallenge({ userId, email, identifier }) {
  const db = getDb();
  const code = generateLoginCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);

  await db.execute(sql`
    UPDATE public.login_verification_codes
    SET consumed_at = now()
    WHERE user_id = ${userId} AND consumed_at IS NULL
  `);

  const result = await db.execute(sql`
    INSERT INTO public.login_verification_codes (user_id, email, identifier_hash, code_hash, expires_at)
    VALUES (
      ${userId},
      ${email},
      ${identifierHash(identifier)},
      ${codeHash(userId, code)},
      ${expiresAt.toISOString()}::timestamptz
    )
    RETURNING id
  `);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("login_challenge_not_created");
  return { id, code, expiresInSeconds: Math.round(CODE_TTL_MS / 1000) };
}

async function getResendCooldownSeconds(userId) {
  const db = getDb();
  const result = await db.execute(sql`
    SELECT GREATEST(
      0,
      CEIL(EXTRACT(EPOCH FROM (created_at + (${RESEND_COOLDOWN_MS} * interval '1 millisecond') - now())))
    )::int AS retry_after_seconds
    FROM public.login_verification_codes
    WHERE user_id = ${userId} AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
  `);
  const retryAfter = Number(result.rows[0]?.retry_after_seconds);
  return Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 0;
}

async function deleteLoginChallenge(id) {
  const db = getDb();
  await db.execute(sql`
    DELETE FROM public.login_verification_codes
    WHERE id = ${id} AND consumed_at IS NULL
  `);
}

async function verifyLoginCode({ identifier, code }) {
  const db = getDb();
  const result = await db.execute(sql`
    SELECT id, user_id, email, code_hash, attempts, expires_at
    FROM public.login_verification_codes
    WHERE identifier_hash = ${identifierHash(identifier)} AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
  `);
  const challenge = result.rows[0];
  if (!challenge) return { status: "expired" };
  if (new Date(challenge.expires_at).getTime() <= Date.now()) return { status: "expired" };
  if (Number(challenge.attempts) >= MAX_CODE_ATTEMPTS) return { status: "locked" };

  const expected = Buffer.from(String(challenge.code_hash), "hex");
  const provided = Buffer.from(codeHash(challenge.user_id, code), "hex");
  const matches = expected.length === provided.length && timingSafeEqual(expected, provided);

  if (matches) {
    const consumed = await db.execute(sql`
      UPDATE public.login_verification_codes
      SET consumed_at = now(), attempts = attempts + 1
      WHERE id = ${challenge.id} AND consumed_at IS NULL AND expires_at > now()
      RETURNING id
    `);
    if (!consumed.rows[0]) return { status: "expired" };
    return { status: "ok", userId: challenge.user_id, email: challenge.email };
  }

  const failed = await db.execute(sql`
    UPDATE public.login_verification_codes
    SET attempts = attempts + 1
    WHERE id = ${challenge.id} AND consumed_at IS NULL
    RETURNING attempts
  `);
  const attempts = Number(failed.rows[0]?.attempts ?? MAX_CODE_ATTEMPTS);
  if (attempts >= MAX_CODE_ATTEMPTS) return { status: "locked" };
  return { status: "invalid", attemptsLeft: MAX_CODE_ATTEMPTS - attempts };
}

// Mints a one-time Supabase token for the verified customer. The browser
// exchanges it for a session with verifyOtp, so the code check is what grants
// access rather than a repeated password sign-in.
async function createSessionTokenForEmail(email) {
  const { origin, serviceKey } = supabaseSettings();
  if (!serviceKey) throw new Error("supabase_admin_not_configured");
  const response = await fetch(`${origin}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "magiclink", email }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.hashed_token !== "string" || !result.hashed_token) {
    const error = new Error("supabase_login_link_failed");
    error.statusCode = response.status;
    error.providerCode = result.error_code || result.code || "auth_provider_error";
    throw error;
  }
  return { tokenHash: result.hashed_token, type: "magiclink" };
}

module.exports = {
  CODE_TTL_MS,
  MAX_CODE_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  createLoginChallenge,
  createSessionTokenForEmail,
  deleteLoginChallenge,
  generateLoginCode,
  getResendCooldownSeconds,
  identifierHash,
  maskEmail,
  normalizeIdentifier,
  verifyLoginCode,
  verifyPasswordCredentials,
};

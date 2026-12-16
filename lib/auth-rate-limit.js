const { createHmac } = require("node:crypto");
const { sql } = require("drizzle-orm");
const { db } = require("./db");

let cleanupCounter = 0;

function hashRateLimitKey(key) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.RESEND_API_KEY;
  if (!secret) throw new Error("auth_rate_limit_secret_missing");
  return createHmac("sha256", secret).update(String(key)).digest("hex");
}

async function consumeRateLimit(key, limit, windowMs) {
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1000) {
    throw new Error("invalid_rate_limit_configuration");
  }

  const keyHash = hashRateLimitKey(key);
  const result = await db.execute(sql`
    INSERT INTO public.auth_email_rate_limits (key_hash, attempts, reset_at, updated_at)
    VALUES (${keyHash}, 1, now() + (${windowMs} * interval '1 millisecond'), now())
    ON CONFLICT (key_hash) DO UPDATE SET
      attempts = CASE
        WHEN public.auth_email_rate_limits.reset_at <= now() THEN 1
        ELSE public.auth_email_rate_limits.attempts + 1
      END,
      reset_at = CASE
        WHEN public.auth_email_rate_limits.reset_at <= now()
          THEN now() + (${windowMs} * interval '1 millisecond')
        ELSE public.auth_email_rate_limits.reset_at
      END,
      updated_at = now()
    RETURNING attempts
  `);

  cleanupCounter += 1;
  if (cleanupCounter % 100 === 0) {
    void db.execute(sql`
      WITH expired_keys AS (
        SELECT key_hash
        FROM public.auth_email_rate_limits
        WHERE reset_at < now() - interval '1 day'
        LIMIT 500
      )
      DELETE FROM public.auth_email_rate_limits
      WHERE key_hash IN (SELECT key_hash FROM expired_keys)
    `).catch((error) => {
      console.error("[auth-email] rate_limit_cleanup_failed", { name: error?.name || "unknown_error" });
    });
  }

  return Number(result.rows[0]?.attempts || 0) <= limit;
}

module.exports = { consumeRateLimit };

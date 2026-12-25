function allowedRedirects(req) {
  const requestOrigin = new URL(req.headers.origin);
  const configuredRedirect = process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL;
  const configured = configuredRedirect ? new URL(configuredRedirect) : null;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL;
  const siteOrigin = siteUrl ? new URL(siteUrl).origin : null;
  return [
    { origin: requestOrigin.origin, pathname: "/auth/callback" },
    { origin: siteOrigin, pathname: "/auth/callback" },
    { origin: configured?.origin, pathname: configured?.pathname },
  ].filter((entry) => entry.origin && entry.pathname);
}

function resolveAuthRedirect(req, redirectTo, expectedNext) {
  if (typeof redirectTo !== "string" || redirectTo.length > 2048) return null;
  try {
    const requested = new URL(redirectTo);
    if (requested.username || requested.password || requested.hash) return null;
    if (requested.searchParams.get("next") !== expectedNext) return null;
    const allowed = allowedRedirects(req).some((entry) =>
      entry.origin === requested.origin && entry.pathname === requested.pathname);
    return allowed ? requested.toString() : null;
  } catch {
    return null;
  }
}

module.exports = { resolveAuthRedirect };

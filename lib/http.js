function sendJson(res, statusCode, payload) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.status(statusCode).json(payload);
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return false;

  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") return false;
    const normalizeHost = (value) => value.trim().toLowerCase().replace(/\.$/, "");
    return normalizeHost(parsedOrigin.host) === normalizeHost(host);
  } catch {
    return false;
  }
}

module.exports = { isSameOrigin, sendJson };

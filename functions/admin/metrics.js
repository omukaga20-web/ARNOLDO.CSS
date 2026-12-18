const { adminRequest, requireAdministrator } = require("../../lib/customer-account");
const { sendJson } = require("../../lib/http");

function reportingWindow(period) {
  const now = new Date();
  const nairobiDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const todayStart = new Date(`${nairobiDate}T00:00:00+03:00`);
  let start;
  if (period === "today") start = todayStart;
  else if (period === "month") start = new Date(`${nairobiDate.slice(0, 7)}-01T00:00:00+03:00`);
  else {
    const days = Number(period || 30);
    if (![7, 30].includes(days)) throw new Error("Choose a supported reporting period.");
    start = new Date(todayStart.getTime() - (days - 1) * 86400000);
  }
  return { start: start.toISOString(), end: now.toISOString() };
}

module.exports = async function adminMetrics(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  try {
    const admin = await requireAdministrator(req);
    if (!admin) return sendJson(res, 403, { error: "Administrator access is required." });
    const { start, end } = reportingWindow(String(req.query?.period || "30"));
    const metrics = await adminRequest("rpc/admin_dashboard_metrics", {
      method: "POST",
      body: JSON.stringify({ p_start: start, p_end: end }),
    });
    return sendJson(res, 200, { metrics, start, end, timezone: "Africa/Nairobi" });
  } catch (error) {
    if (/supported reporting period/.test(error.message)) return sendJson(res, 400, { error: error.message });
    return sendJson(res, 503, { error: "Sales reporting is temporarily unavailable." });
  }
};

function normalizeKenyanPhone(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input || !/^[+0-9()\s-]+$/.test(input)) return null;

  const compact = input.replace(/[()\s-]/g, "");
  const match = compact.match(/^(?:0|\+?254)([17]\d{8})$/);
  return match ? `+254${match[1]}` : null;
}

module.exports = { normalizeKenyanPhone };

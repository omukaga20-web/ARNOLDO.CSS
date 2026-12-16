function normalizeKenyanPhoneNumber(value) {
  const input = String(value || "").trim();
  if (!/^\+?[0-9\s()-]+$/.test(input)) return null;

  const digits = input.replace(/\D/g, "");
  const local = digits.startsWith("254") ? `0${digits.slice(3)}` : digits;
  return /^(?:07|01)\d{8}$/.test(local) ? `254${local.slice(1)}` : null;
}

function getProductTotals(items, products) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 20 || !Array.isArray(products)) return null;

  const catalog = new Map();
  for (const product of products) {
    const price = Number(product?.price);
    const stock = Number(product?.stock_quantity);
    if (
      typeof product?.name !== "string"
      || !Number.isSafeInteger(price)
      || price < 1
      || !Number.isSafeInteger(stock)
      || stock < 0
    ) continue;
    catalog.set(product.name, catalog.has(product.name) ? null : { price, stock });
  }

  const quantities = new Map();
  for (const item of items) {
    if (!item || typeof item.name !== "string" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) return null;
    quantities.set(item.name, (quantities.get(item.name) || 0) + item.quantity);
  }

  const normalizedItems = [];
  for (const [name, quantity] of quantities) {
    const product = catalog.get(name);
    if (!product || quantity > 10 || quantity > product.stock) return null;
    normalizedItems.push({ name, quantity, unitPrice: product.price });
  }

  return {
    items: normalizedItems,
    amount: normalizedItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
  };
}

module.exports = { getProductTotals, normalizeKenyanPhoneNumber };

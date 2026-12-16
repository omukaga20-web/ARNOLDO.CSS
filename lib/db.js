const { drizzle } = require("drizzle-orm/node-postgres");
const { Pool } = require("pg");
const { authEmailRateLimits, paymentOrders } = require("./schema");

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to process checkout.");
}

const pool = global.paymentPool || new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  idleTimeoutMillis: 30000,
});

global.paymentPool = pool;

const db = global.paymentDb || drizzle(pool, { schema: { authEmailRateLimits, paymentOrders } });
global.paymentDb = db;

module.exports = { db };

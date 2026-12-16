const {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} = require("drizzle-orm/pg-core");

const authEmailRateLimits = pgTable("auth_email_rate_limits", {
  keyHash: text("key_hash").primaryKey(),
  attempts: integer("attempts").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

const paymentOrders = pgTable("payment_orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  provider: text("provider").notNull().default("daraja"),
  externalReference: text("external_reference").notNull().unique(),
  phoneNumber: text("phone_number").notNull(),
  amount: integer("amount").notNull(),
  items: jsonb("items").notNull(),
  status: text("status").notNull().default("pending"),
  providerReference: text("provider_reference"),
  merchantRequestId: text("merchant_request_id"),
  mpesaReceipt: text("mpesa_receipt"),
  checkoutRequestId: text("checkout_request_id"),
  callbackPayload: jsonb("callback_payload"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

module.exports = { authEmailRateLimits, paymentOrders };

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('cash', 'nequi', 'transfer');

-- CreateEnum
CREATE TYPE "prepayment_policy" AS ENUM ('never', 'transfer_only', 'new_customers');

-- CreateEnum
CREATE TYPE "staff_role" AS ENUM ('staff', 'owner');

-- CreateEnum
CREATE TYPE "conversation_mode" AS ENUM ('bot', 'human');

-- CreateEnum
CREATE TYPE "message_author" AS ENUM ('customer', 'bot', 'staff');

-- CreateEnum
CREATE TYPE "message_kind" AS ENUM ('text', 'audio', 'image', 'unsupported');

-- CreateEnum
CREATE TYPE "outbox_status" AS ENUM ('pending', 'sent', 'delivered', 'read', 'failed');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('pending_approval', 'confirmed', 'preparing', 'on_the_way', 'delivered', 'cancelled', 'rejected');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('pending', 'receipt_received', 'paid');

-- CreateEnum
CREATE TYPE "taken_by" AS ENUM ('bot', 'staff');

-- CreateEnum
CREATE TYPE "order_event_kind" AS ENUM ('transition', 'modification', 'payment');

-- CreateEnum
CREATE TYPE "actor_kind" AS ENUM ('customer', 'staff', 'system');

-- CreateEnum
CREATE TYPE "kitchen_destination" AS ENUM ('panel', 'pos');

-- CreateTable
CREATE TABLE "restaurants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "whatsapp_number" TEXT NOT NULL,
    "whatsapp_phone_number_id" TEXT NOT NULL,
    "whatsapp_token_encrypted" TEXT,
    "opening_hours" JSONB NOT NULL DEFAULT '[]',
    "payment_methods" "payment_method"[] DEFAULT ARRAY[]::"payment_method"[],
    "manual_approval_threshold" INTEGER NOT NULL DEFAULT 300000,
    "prepayment_policy" "prepayment_policy" NOT NULL DEFAULT 'never',
    "max_quantity_per_item" INTEGER NOT NULL DEFAULT 20,
    "max_items_per_order" INTEGER NOT NULL DEFAULT 50,
    "max_turns_per_conversation" INTEGER NOT NULL DEFAULT 60,
    "max_tokens_per_conversation" INTEGER NOT NULL DEFAULT 500000,
    "max_concurrent_turns" INTEGER NOT NULL DEFAULT 8,
    "policies" TEXT NOT NULL DEFAULT '',
    "faqs" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "staff_role" NOT NULL DEFAULT 'staff',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modifier_groups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "min_choices" INTEGER NOT NULL DEFAULT 0,
    "max_choices" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "modifier_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modifiers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "modifier_group_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "additional_price" INTEGER NOT NULL DEFAULT 0,
    "available" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "modifiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "neighborhoods" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fee" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "delivery_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "last_address" TEXT,
    "data_notice_sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "mode" "conversation_mode" NOT NULL DEFAULT 'bot',
    "escalation_reason" TEXT,
    "assigned_staff_user_id" UUID,
    "last_customer_message_at" TIMESTAMPTZ(3),
    "stalled_turns" INTEGER NOT NULL DEFAULT 0,
    "turn_count" INTEGER NOT NULL DEFAULT 0,
    "token_count" INTEGER NOT NULL DEFAULT 0,
    "turn_pending_since" TIMESTAMPTZ(3),
    "turn_ready_at" TIMESTAMPTZ(3),
    "turn_lease_id" UUID,
    "turn_lease_expires_at" TIMESTAMPTZ(3),
    "turn_attempts" INTEGER NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "whatsapp_message_id" TEXT,
    "author" "message_author" NOT NULL,
    "kind" "message_kind" NOT NULL,
    "text" TEXT,
    "whatsapp_media_id" TEXT,
    "media_key" TEXT,
    "staff_user_id" UUID,
    "turn_id" UUID,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "message_id" UUID,
    "sequence" BIGSERIAL NOT NULL,
    "text" TEXT NOT NULL,
    "status" "outbox_status" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "whatsapp_message_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "address" TEXT,
    "delivery_zone_id" UUID,
    "payment_method" "payment_method",
    "summary_fingerprint" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "cart_id" UUID NOT NULL,
    "status" "order_status" NOT NULL,
    "payment_method" "payment_method" NOT NULL,
    "address" TEXT NOT NULL,
    "delivery_zone_id" UUID NOT NULL,
    "delivery_fee" INTEGER NOT NULL,
    "subtotal" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "taken_by" "taken_by" NOT NULL,
    "payment_status" "payment_status" NOT NULL DEFAULT 'pending',
    "paid_with" "payment_method",
    "paid_at" TIMESTAMPTZ(3),
    "paid_by_staff_user_id" UUID,
    "receipt_message_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "modifiers" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "kind" "order_event_kind" NOT NULL,
    "from_status" "order_status",
    "to_status" "order_status",
    "from_payment_status" "payment_status",
    "to_payment_status" "payment_status",
    "detail" JSONB NOT NULL DEFAULT '{}',
    "actor" "actor_kind" NOT NULL,
    "staff_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kitchen_tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "destination" "kitchen_destination" NOT NULL,
    "seen_by_staff_user_id" UUID,
    "seen_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kitchen_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurants_whatsapp_phone_number_id_key" ON "restaurants"("whatsapp_phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_username_key" ON "staff_users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_restaurant_id_id_key" ON "staff_users"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "products_restaurant_id_id_key" ON "products"("restaurant_id", "id");

-- CreateIndex
CREATE INDEX "modifier_groups_restaurant_id_product_id_idx" ON "modifier_groups"("restaurant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "modifier_groups_restaurant_id_id_key" ON "modifier_groups"("restaurant_id", "id");

-- CreateIndex
CREATE INDEX "modifiers_restaurant_id_modifier_group_id_idx" ON "modifiers"("restaurant_id", "modifier_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "modifiers_restaurant_id_id_key" ON "modifiers"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_zones_restaurant_id_id_key" ON "delivery_zones"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_restaurant_id_id_key" ON "customers"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_restaurant_id_phone_key" ON "customers"("restaurant_id", "phone");

-- CreateIndex
CREATE INDEX "conversations_restaurant_id_customer_id_idx" ON "conversations"("restaurant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_restaurant_id_id_key" ON "conversations"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_whatsapp_message_id_key" ON "messages"("whatsapp_message_id");

-- CreateIndex
CREATE INDEX "messages_restaurant_id_conversation_id_sequence_idx" ON "messages"("restaurant_id", "conversation_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "messages_restaurant_id_id_key" ON "messages"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_messages_whatsapp_message_id_key" ON "outbox_messages"("whatsapp_message_id");

-- CreateIndex
CREATE INDEX "outbox_messages_restaurant_id_conversation_id_sequence_idx" ON "outbox_messages"("restaurant_id", "conversation_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_messages_restaurant_id_id_key" ON "outbox_messages"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_messages_restaurant_id_idempotency_key_key" ON "outbox_messages"("restaurant_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_messages_restaurant_id_message_id_key" ON "outbox_messages"("restaurant_id", "message_id");

-- CreateIndex
CREATE INDEX "carts_restaurant_id_conversation_id_idx" ON "carts"("restaurant_id", "conversation_id");

-- CreateIndex
CREATE UNIQUE INDEX "carts_restaurant_id_id_key" ON "carts"("restaurant_id", "id");

-- CreateIndex
CREATE INDEX "orders_restaurant_id_status_created_at_idx" ON "orders"("restaurant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "orders_restaurant_id_customer_id_created_at_idx" ON "orders"("restaurant_id", "customer_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_restaurant_id_conversation_id_idx" ON "orders"("restaurant_id", "conversation_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_restaurant_id_id_key" ON "orders"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_restaurant_id_code_key" ON "orders"("restaurant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "orders_restaurant_id_cart_id_key" ON "orders"("restaurant_id", "cart_id");

-- CreateIndex
CREATE INDEX "order_items_restaurant_id_product_id_idx" ON "order_items"("restaurant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_restaurant_id_id_key" ON "order_items"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_restaurant_id_order_id_position_key" ON "order_items"("restaurant_id", "order_id", "position");

-- CreateIndex
CREATE INDEX "order_events_restaurant_id_order_id_sequence_idx" ON "order_events"("restaurant_id", "order_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "order_events_restaurant_id_id_key" ON "order_events"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "kitchen_tickets_restaurant_id_id_key" ON "kitchen_tickets"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "kitchen_tickets_restaurant_id_order_id_destination_key" ON "kitchen_tickets"("restaurant_id", "order_id", "destination");

-- AddForeignKey
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "modifier_groups" ADD CONSTRAINT "modifier_groups_restaurant_id_product_id_fkey" FOREIGN KEY ("restaurant_id", "product_id") REFERENCES "products"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_restaurant_id_modifier_group_id_fkey" FOREIGN KEY ("restaurant_id", "modifier_group_id") REFERENCES "modifier_groups"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "delivery_zones" ADD CONSTRAINT "delivery_zones_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_restaurant_id_customer_id_fkey" FOREIGN KEY ("restaurant_id", "customer_id") REFERENCES "customers"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_restaurant_id_assigned_staff_user_id_fkey" FOREIGN KEY ("restaurant_id", "assigned_staff_user_id") REFERENCES "staff_users"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_restaurant_id_conversation_id_fkey" FOREIGN KEY ("restaurant_id", "conversation_id") REFERENCES "conversations"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_restaurant_id_staff_user_id_fkey" FOREIGN KEY ("restaurant_id", "staff_user_id") REFERENCES "staff_users"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_restaurant_id_conversation_id_fkey" FOREIGN KEY ("restaurant_id", "conversation_id") REFERENCES "conversations"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_restaurant_id_message_id_fkey" FOREIGN KEY ("restaurant_id", "message_id") REFERENCES "messages"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_restaurant_id_conversation_id_fkey" FOREIGN KEY ("restaurant_id", "conversation_id") REFERENCES "conversations"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_restaurant_id_delivery_zone_id_fkey" FOREIGN KEY ("restaurant_id", "delivery_zone_id") REFERENCES "delivery_zones"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_customer_id_fkey" FOREIGN KEY ("restaurant_id", "customer_id") REFERENCES "customers"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_conversation_id_fkey" FOREIGN KEY ("restaurant_id", "conversation_id") REFERENCES "conversations"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_cart_id_fkey" FOREIGN KEY ("restaurant_id", "cart_id") REFERENCES "carts"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_delivery_zone_id_fkey" FOREIGN KEY ("restaurant_id", "delivery_zone_id") REFERENCES "delivery_zones"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_paid_by_staff_user_id_fkey" FOREIGN KEY ("restaurant_id", "paid_by_staff_user_id") REFERENCES "staff_users"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_receipt_message_id_fkey" FOREIGN KEY ("restaurant_id", "receipt_message_id") REFERENCES "messages"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_restaurant_id_order_id_fkey" FOREIGN KEY ("restaurant_id", "order_id") REFERENCES "orders"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_restaurant_id_product_id_fkey" FOREIGN KEY ("restaurant_id", "product_id") REFERENCES "products"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_restaurant_id_order_id_fkey" FOREIGN KEY ("restaurant_id", "order_id") REFERENCES "orders"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_restaurant_id_staff_user_id_fkey" FOREIGN KEY ("restaurant_id", "staff_user_id") REFERENCES "staff_users"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_restaurant_id_order_id_fkey" FOREIGN KEY ("restaurant_id", "order_id") REFERENCES "orders"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_restaurant_id_seen_by_staff_user_id_fkey" FOREIGN KEY ("restaurant_id", "seen_by_staff_user_id") REFERENCES "staff_users"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------------------------------------
-- From here on, everything Prisma cannot describe. Written by hand; see docs/modelo-de-datos.md.
-- ---------------------------------------------------------------------------------------------

-- Only one open conversation per customer, and one open cart per conversation.
CREATE UNIQUE INDEX "conversations_one_open_per_customer" ON "conversations" ("restaurant_id", "customer_id") WHERE "closed_at" IS NULL;
CREATE UNIQUE INDEX "carts_one_open_per_conversation" ON "carts" ("restaurant_id", "conversation_id") WHERE "closed_at" IS NULL;

-- The queues: only the rows that have work, so they stay small however long the history gets.
CREATE INDEX "conversations_pending_turns" ON "conversations" ("turn_pending_since") WHERE "turn_pending_since" IS NOT NULL AND "turn_lease_id" IS NULL;
CREATE INDEX "conversations_leased_turns" ON "conversations" ("turn_lease_expires_at") WHERE "turn_lease_id" IS NOT NULL;
CREATE INDEX "outbox_messages_pending" ON "outbox_messages" ("conversation_id", "sequence") WHERE "status" = 'pending';

ALTER TABLE "restaurants"
  ALTER COLUMN "payment_methods" SET NOT NULL,
  ADD CONSTRAINT "restaurants_whatsapp_number_check" CHECK ("whatsapp_number" ~ '^[1-9][0-9]{6,14}$'),
  ADD CONSTRAINT "restaurants_opening_hours_check" CHECK (jsonb_typeof("opening_hours") = 'array'),
  ADD CONSTRAINT "restaurants_faqs_check" CHECK (jsonb_typeof("faqs") = 'array'),
  ADD CONSTRAINT "restaurants_limits_check" CHECK (
    "manual_approval_threshold" >= 0 AND "max_quantity_per_item" > 0 AND "max_items_per_order" > 0
    AND "max_turns_per_conversation" > 0 AND "max_tokens_per_conversation" > 0 AND "max_concurrent_turns" > 0
  );

ALTER TABLE "staff_users"
  ADD CONSTRAINT "staff_users_username_check" CHECK ("username" <> '' AND "username" = lower(btrim("username")));

ALTER TABLE "products" ADD CONSTRAINT "products_price_check" CHECK ("price" >= 0);

ALTER TABLE "modifier_groups"
  ADD CONSTRAINT "modifier_groups_choices_check" CHECK ("min_choices" >= 0 AND "max_choices" >= 1 AND "min_choices" <= "max_choices");

ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_additional_price_check" CHECK ("additional_price" >= 0);

ALTER TABLE "delivery_zones"
  ALTER COLUMN "neighborhoods" SET NOT NULL,
  ADD CONSTRAINT "delivery_zones_fee_check" CHECK ("fee" >= 0);

ALTER TABLE "customers" ADD CONSTRAINT "customers_phone_check" CHECK ("phone" ~ '^[1-9][0-9]{6,14}$');

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_counters_check" CHECK (
    "stalled_turns" >= 0 AND "turn_count" >= 0 AND "token_count" >= 0 AND "turn_attempts" >= 0
  ),
  ADD CONSTRAINT "conversations_pending_turn_check" CHECK (("turn_pending_since" IS NULL) = ("turn_ready_at" IS NULL)),
  ADD CONSTRAINT "conversations_lease_check" CHECK (("turn_lease_id" IS NULL) = ("turn_lease_expires_at" IS NULL));

ALTER TABLE "messages"
  ADD CONSTRAINT "messages_customer_check" CHECK ("author" <> 'customer' OR "whatsapp_message_id" IS NOT NULL),
  ADD CONSTRAINT "messages_staff_check" CHECK (("author" = 'staff') = ("staff_user_id" IS NOT NULL)),
  ADD CONSTRAINT "messages_tokens_check" CHECK ("tokens" >= 0);

ALTER TABLE "outbox_messages"
  ADD CONSTRAINT "outbox_messages_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "outbox_messages_sent_check" CHECK ("status" IN ('pending', 'failed') OR "whatsapp_message_id" IS NOT NULL);

ALTER TABLE "carts" ADD CONSTRAINT "carts_items_check" CHECK (jsonb_typeof("items") = 'array');

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_amounts_check" CHECK ("subtotal" >= 0 AND "delivery_fee" >= 0 AND "total" = "subtotal" + "delivery_fee"),
  -- Paid means who, when and with what; anything else has none of them.
  ADD CONSTRAINT "orders_paid_check" CHECK (
    num_nonnulls("paid_with", "paid_at", "paid_by_staff_user_id") = CASE WHEN "payment_status" = 'paid' THEN 3 ELSE 0 END
  );

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_amounts_check" CHECK ("quantity" > 0 AND "unit_price" >= 0 AND "position" >= 0),
  ADD CONSTRAINT "order_items_modifiers_check" CHECK (jsonb_typeof("modifiers") = 'array');

ALTER TABLE "order_events"
  ADD CONSTRAINT "order_events_kind_check" CHECK (
    CASE "kind" WHEN 'transition' THEN "to_status" IS NOT NULL WHEN 'payment' THEN "to_payment_status" IS NOT NULL ELSE true END
  ),
  ADD CONSTRAINT "order_events_staff_check" CHECK (("actor" = 'staff') = ("staff_user_id" IS NOT NULL));

ALTER TABLE "kitchen_tickets"
  ADD CONSTRAINT "kitchen_tickets_seen_check" CHECK (("seen_at" IS NULL) = ("seen_by_staff_user_id" IS NULL));

-- The role of the api and worker processes. It owns nothing, so the row policies apply to it.
-- It is created without a login: each environment sets its own password, outside the repository.
DO $$
BEGIN
  -- Roles belong to the server, not to the database: it may exist already, and then the owner does
  -- not need permission to create roles.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'closy_app') THEN
    CREATE ROLE closy_app NOLOGIN;
  END IF;
EXCEPTION
  -- Another database of the same server created it at the same time.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

-- Restaurants and staff accounts are created and changed by the scripts that connect as the owner.
GRANT USAGE ON SCHEMA "public" TO closy_app;
GRANT SELECT ON "restaurants", "staff_users" TO closy_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "products", "modifier_groups", "modifiers", "delivery_zones", "order_items" TO closy_app;
GRANT SELECT, INSERT, UPDATE ON "customers", "conversations", "messages", "outbox_messages", "carts", "orders", "kitchen_tickets" TO closy_app;
GRANT SELECT, INSERT ON "order_events" TO closy_app;
GRANT USAGE ON SEQUENCE "messages_sequence_seq", "outbox_messages_sequence_seq", "order_events_sequence_seq" TO closy_app;

-- The restaurant declared by the current transaction, or null. After a transaction that declared
-- one, the setting stays in the connection as an empty string: that also means "none".
CREATE FUNCTION "current_restaurant_id"() RETURNS uuid
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT nullif(current_setting('app.restaurant_id', true), '')::uuid $$;

ALTER TABLE "restaurants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "restaurants_isolation" ON "restaurants"
  USING ("id" = (SELECT "current_restaurant_id"())) WITH CHECK ("id" = (SELECT "current_restaurant_id"()));

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'staff_users', 'products', 'modifier_groups', 'modifiers', 'delivery_zones', 'customers', 'conversations',
    'messages', 'outbox_messages', 'carts', 'orders', 'order_items', 'order_events', 'kitchen_tickets'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ("restaurant_id" = (SELECT "current_restaurant_id"())) WITH CHECK ("restaurant_id" = (SELECT "current_restaurant_id"()))',
      table_name || '_isolation', table_name
    );
  END LOOP;
END
$$;

-- What happens before the restaurant is known (D-20). These functions run as the owner, so they see
-- every restaurant; in exchange, they only return identifiers. The caller then declares the
-- restaurant and works under its policies. Those that lock a row hold it until the transaction ends.

-- Webhook: the restaurant whose number received the message.
CREATE FUNCTION "find_restaurant_by_phone_number_id"(p_phone_number_id text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT r.id FROM public.restaurants r WHERE r.whatsapp_phone_number_id = p_phone_number_id $$;

-- Panel sign-in: whose account it is. The password is checked later, under the policies.
CREATE FUNCTION "find_staff_user_by_username"(p_username text) RETURNS TABLE ("restaurant_id" uuid, "staff_user_id" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT s.restaurant_id, s.id FROM public.staff_users s WHERE s.username = lower(btrim(p_username)) AND s.active $$;

-- Turns: the oldest conversation that is ready and free, within the total limit and the one of its
-- restaurant. Claims go one at a time: otherwise two workers would count the same turns and exceed
-- the limits. An expired lease keeps counting until the watchdog releases it. It does not look at
-- who attends the conversation: whoever escalates or closes it decides what to do with the turn.
CREATE FUNCTION "lock_next_pending_turn"(p_now timestamptz, p_max_concurrent_turns integer) RETURNS TABLE ("restaurant_id" uuid, "conversation_id" uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('lock_next_pending_turn'));
  IF (SELECT count(*) FROM public.conversations c WHERE c.turn_lease_id IS NOT NULL) >= p_max_concurrent_turns THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT c.restaurant_id, c.id
    FROM public.conversations c
    WHERE c.turn_pending_since IS NOT NULL AND c.turn_ready_at <= p_now AND c.turn_lease_id IS NULL
      AND (
        SELECT count(*) FROM public.conversations running
        WHERE running.restaurant_id = c.restaurant_id AND running.turn_lease_id IS NOT NULL
      ) < (SELECT r.max_concurrent_turns FROM public.restaurants r WHERE r.id = c.restaurant_id)
    ORDER BY c.turn_pending_since, c.id
    LIMIT 1
    FOR UPDATE OF c SKIP LOCKED;
END
$$;

-- Watchdog: a conversation whose worker died or got stuck.
CREATE FUNCTION "lock_next_expired_turn"(p_now timestamptz) RETURNS TABLE ("restaurant_id" uuid, "conversation_id" uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.restaurant_id, c.id
  FROM public.conversations c
  WHERE c.turn_lease_id IS NOT NULL AND c.turn_lease_expires_at <= p_now
  ORDER BY c.turn_lease_expires_at, c.id
  LIMIT 1
  FOR UPDATE OF c SKIP LOCKED
$$;

-- Outbox: the next message to send. Only the oldest pending one of each conversation qualifies, so
-- a retry that waits holds back those behind it and the order is kept.
CREATE FUNCTION "lock_next_outbox_message"(p_now timestamptz) RETURNS TABLE ("restaurant_id" uuid, "outbox_message_id" uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT o.restaurant_id, o.id
  FROM public.outbox_messages o
  WHERE o.status = 'pending' AND o.next_attempt_at <= p_now
    AND NOT EXISTS (
      SELECT FROM public.outbox_messages earlier
      WHERE earlier.conversation_id = o.conversation_id AND earlier.status = 'pending' AND earlier.sequence < o.sequence
    )
  ORDER BY o.next_attempt_at, o.sequence
  LIMIT 1
  FOR UPDATE OF o SKIP LOCKED
$$;

-- Postgres lets everyone run a new function: only the application role may run these.
REVOKE EXECUTE ON FUNCTION
  "current_restaurant_id"(), "find_restaurant_by_phone_number_id"(text), "find_staff_user_by_username"(text),
  "lock_next_pending_turn"(timestamptz, integer), "lock_next_expired_turn"(timestamptz), "lock_next_outbox_message"(timestamptz)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  "current_restaurant_id"(), "find_restaurant_by_phone_number_id"(text), "find_staff_user_by_username"(text),
  "lock_next_pending_turn"(timestamptz, integer), "lock_next_expired_turn"(timestamptz), "lock_next_outbox_message"(timestamptz)
TO closy_app;

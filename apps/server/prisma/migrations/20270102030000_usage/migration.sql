-- CreateTable
CREATE TABLE "usage_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "restaurant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "turn_id" UUID,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "audio_seconds" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "usage_entries_created_at_idx" ON "usage_entries"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "usage_entries_restaurant_id_id_key" ON "usage_entries"("restaurant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_entries_restaurant_id_turn_id_key" ON "usage_entries"("restaurant_id", "turn_id");

-- CreateIndex
CREATE INDEX "outbox_messages_created_at_idx" ON "outbox_messages"("created_at");

-- CreateIndex
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at");

-- AddForeignKey
ALTER TABLE "usage_entries" ADD CONSTRAINT "usage_entries_restaurant_id_conversation_id_fkey" FOREIGN KEY ("restaurant_id", "conversation_id") REFERENCES "conversations"("restaurant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------------------------------------------------------------------------------------------
-- From here on, everything Prisma cannot describe. Written by hand; see docs/modelo-de-datos.md.
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "usage_entries"
  ADD CONSTRAINT "usage_entries_amounts_check" CHECK (
    "input_tokens" >= 0 AND "output_tokens" >= 0 AND "audio_seconds" >= 0
    AND "input_tokens" + "output_tokens" + "audio_seconds" > 0
  );

-- Append-only, like the history of the orders: it is what the service is charged for.
GRANT SELECT, INSERT ON "usage_entries" TO closy_app;
ALTER TABLE "usage_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "usage_entries_isolation" ON "usage_entries"
  USING ("restaurant_id" = (SELECT "current_restaurant_id"())) WITH CHECK ("restaurant_id" = (SELECT "current_restaurant_id"()));

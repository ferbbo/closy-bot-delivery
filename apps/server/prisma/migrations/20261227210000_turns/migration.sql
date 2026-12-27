-- CreateTable
CREATE TABLE "system_settings" (
    "id" BOOLEAN NOT NULL DEFAULT true,
    "max_concurrent_turns" INTEGER NOT NULL DEFAULT 8,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------------------------
-- From here on, everything Prisma cannot describe. Written by hand; see docs/modelo-de-datos.md.
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "system_settings"
  ADD CONSTRAINT "system_settings_single_row_check" CHECK ("id"),
  ADD CONSTRAINT "system_settings_limits_check" CHECK ("max_concurrent_turns" > 0);

INSERT INTO "system_settings" DEFAULT VALUES;

-- It belongs to no restaurant, so it has no policy: the application sees nothing in it, and has no
-- permission either. Only the owner changes it, and only the function below reads it.
ALTER TABLE "system_settings" ENABLE ROW LEVEL SECURITY;

-- Turns that may run at once in all the restaurants (P-08).
CREATE FUNCTION "max_concurrent_turns"() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT s.max_concurrent_turns FROM public.system_settings s $$;

-- Watchdog: an open conversation that nobody has written in since that moment, and that can be
-- closed (P-07). Not while a person has it, because only a person gives it back to the bot; nor with
-- a turn waiting or running, nor with an order on its way. A message that arrives meanwhile leaves
-- a turn pending in the locked row, and Postgres checks that row again before returning it.
CREATE FUNCTION "lock_next_idle_conversation"(p_idle_since timestamptz) RETURNS TABLE ("restaurant_id" uuid, "conversation_id" uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.restaurant_id, c.id
  FROM public.conversations c
  WHERE c.closed_at IS NULL AND c.mode = 'bot' AND c.turn_pending_since IS NULL AND c.turn_lease_id IS NULL
    AND c.created_at <= p_idle_since
    AND NOT EXISTS (
      SELECT FROM public.messages m
      WHERE m.restaurant_id = c.restaurant_id AND m.conversation_id = c.id AND m.created_at > p_idle_since
    )
    AND NOT EXISTS (
      SELECT FROM public.orders o
      WHERE o.restaurant_id = c.restaurant_id AND o.conversation_id = c.id
        AND o.status NOT IN ('delivered', 'cancelled', 'rejected')
    )
  ORDER BY c.created_at, c.id
  LIMIT 1
  FOR UPDATE OF c SKIP LOCKED
$$;

REVOKE EXECUTE ON FUNCTION "max_concurrent_turns"(), "lock_next_idle_conversation"(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "max_concurrent_turns"(), "lock_next_idle_conversation"(timestamptz) TO closy_app;

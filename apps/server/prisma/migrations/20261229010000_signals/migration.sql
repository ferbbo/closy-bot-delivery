-- CreateIndex
CREATE INDEX "messages_created_at_idx" ON "messages"("created_at");

-- ---------------------------------------------------------------------------------------------
-- From here on, everything Prisma cannot describe. Written by hand; see docs/modelo-de-datos.md.
-- ---------------------------------------------------------------------------------------------

CREATE INDEX "outbox_messages_failed" ON "outbox_messages" ("updated_at") WHERE "status" = 'failed';

-- What the worker watches of all the restaurants together (D-20): they only return numbers, never
-- whose they are. The names are the ones of the signals in the code.

-- slow_turns: from the last message of the customer to the answer, in the last half hour. With
-- percentile_disc and twenty answers, a single slow one is not a trend.
CREATE FUNCTION "current_signals"(p_now timestamptz) RETURNS TABLE (
  "oldest_pending_turn" double precision, "slow_turns" double precision,
  "failed_messages" integer, "database_connections" double precision
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT
    (SELECT extract(epoch FROM p_now - min(c.turn_pending_since))
      FROM public.conversations c WHERE c.turn_pending_since IS NOT NULL)::double precision,
    (SELECT CASE WHEN count(*) >= 20 THEN percentile_disc(0.95) WITHIN GROUP (ORDER BY answered.seconds) END
      FROM (
        SELECT extract(epoch FROM answer.created_at - max(question.created_at))::double precision AS seconds
        FROM public.messages answer
        JOIN public.messages question
          ON question.restaurant_id = answer.restaurant_id AND question.conversation_id = answer.conversation_id
          AND question.turn_id = answer.turn_id AND question.author = 'customer'
        WHERE answer.created_at > p_now - interval '30 minutes' AND answer.author = 'bot'
        GROUP BY answer.id
      ) AS answered),
    (SELECT count(*)::integer FROM public.outbox_messages o
      WHERE o.status = 'failed' AND o.updated_at > p_now - interval '10 minutes'),
    (SELECT sum(d.numbackends)::double precision FROM pg_catalog.pg_stat_database d)
      / pg_catalog.current_setting('max_connections')::double precision
$$;

-- How much the cost of an order grew, from the seven days before to the last seven. Null with less
-- than twenty orders in either week: there, one long conversation changes the average.
CREATE FUNCTION "weekly_signals"(p_now timestamptz) RETURNS TABLE (
  "tokens_per_order" double precision, "messages_per_order" double precision
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH ordered AS (
    SELECT count(*) FILTER (WHERE o.created_at > p_now - interval '7 days')::double precision AS after,
      count(*) FILTER (WHERE o.created_at <= p_now - interval '7 days')::double precision AS before
    FROM public.orders o WHERE o.created_at > p_now - interval '14 days'
  ), spent AS (
    SELECT sum(m.tokens) FILTER (WHERE m.created_at > p_now - interval '7 days')::double precision AS tokens_after,
      sum(m.tokens) FILTER (WHERE m.created_at <= p_now - interval '7 days')::double precision AS tokens_before,
      count(*) FILTER (WHERE m.created_at > p_now - interval '7 days')::double precision AS messages_after,
      count(*) FILTER (WHERE m.created_at <= p_now - interval '7 days')::double precision AS messages_before
    FROM public.messages m WHERE m.created_at > p_now - interval '14 days' AND m.author <> 'customer'
  )
  SELECT
    CASE WHEN o.after >= 20 AND o.before >= 20
      THEN (s.tokens_after / o.after) / nullif(s.tokens_before / o.before, 0) - 1 END,
    CASE WHEN o.after >= 20 AND o.before >= 20
      THEN (s.messages_after / o.after) / nullif(s.messages_before / o.before, 0) - 1 END
  FROM ordered o CROSS JOIN spent s
$$;

REVOKE EXECUTE ON FUNCTION "current_signals"(timestamptz), "weekly_signals"(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "current_signals"(timestamptz), "weekly_signals"(timestamptz) TO closy_app;

-- What whoever operates the service sees of each business (F-29). Nobody else crosses restaurants:
-- these two functions only return sums by restaurant and its name, never a row of a customer.

-- Orders that the agent took in that time, by their status of today. "helped": somebody of the
-- restaurant wrote in the conversation before the order, since the order before it.
CREATE FUNCTION "business_orders"(p_from timestamptz, p_to timestamptz) RETURNS TABLE (
  "restaurant_id" uuid,
  "status" order_status,
  "helped" boolean,
  "orders" integer,
  "total" double precision
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT taken.restaurant_id, taken.status, taken.helped, count(*)::integer, sum(taken.total)::double precision
  FROM (
    SELECT o.restaurant_id, o.status, o.total, EXISTS (
      SELECT FROM public.messages m
      WHERE m.restaurant_id = o.restaurant_id AND m.conversation_id = o.conversation_id
        AND m.author = 'staff' AND m.created_at <= o.created_at
        AND NOT EXISTS (
          SELECT FROM public.orders previous
          WHERE previous.restaurant_id = o.restaurant_id AND previous.conversation_id = o.conversation_id
            AND previous.created_at < o.created_at AND previous.created_at >= m.created_at
        )
    ) AS helped
    FROM public.orders o
    WHERE o.created_at >= p_from AND o.created_at < p_to AND o.taken_by = 'bot'
  ) taken
  GROUP BY taken.restaurant_id, taken.status, taken.helped
$$;

-- Every restaurant, also the ones without movement, with what it used in that time. The messages
-- are the ones that Meta accepted: the others cost nothing.
CREATE FUNCTION "business_usage"(p_from timestamptz, p_to timestamptz) RETURNS TABLE (
  "restaurant_id" uuid,
  "name" text,
  "conversations" integer,
  "conversations_with_staff" integer,
  "messages_sent" integer,
  "input_tokens" double precision,
  "output_tokens" double precision,
  "audio_seconds" double precision
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH talked AS (
    SELECT m.restaurant_id,
      count(DISTINCT m.conversation_id) FILTER (WHERE m.author = 'customer') AS conversations,
      count(DISTINCT m.conversation_id) FILTER (WHERE m.author = 'staff') AS with_staff
    FROM public.messages m
    WHERE m.created_at >= p_from AND m.created_at < p_to
    GROUP BY m.restaurant_id
  ), sent AS (
    SELECT o.restaurant_id, count(*) AS messages
    FROM public.outbox_messages o
    WHERE o.created_at >= p_from AND o.created_at < p_to AND o.status IN ('sent', 'delivered', 'read')
    GROUP BY o.restaurant_id
  ), spent AS (
    SELECT u.restaurant_id, sum(u.input_tokens) AS input_tokens, sum(u.output_tokens) AS output_tokens,
      sum(u.audio_seconds) AS audio_seconds
    FROM public.usage_entries u
    WHERE u.created_at >= p_from AND u.created_at < p_to
    GROUP BY u.restaurant_id
  )
  SELECT r.id, r.name,
    coalesce(talked.conversations, 0)::integer, coalesce(talked.with_staff, 0)::integer,
    coalesce(sent.messages, 0)::integer,
    coalesce(spent.input_tokens, 0)::double precision, coalesce(spent.output_tokens, 0)::double precision,
    coalesce(spent.audio_seconds, 0)::double precision
  FROM public.restaurants r
  LEFT JOIN talked ON talked.restaurant_id = r.id
  LEFT JOIN sent ON sent.restaurant_id = r.id
  LEFT JOIN spent ON spent.restaurant_id = r.id
  ORDER BY r.name, r.id
$$;

REVOKE EXECUTE ON FUNCTION "business_orders"(timestamptz, timestamptz), "business_usage"(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "business_orders"(timestamptz, timestamptz), "business_usage"(timestamptz, timestamptz) TO closy_app;

-- CreateTable
CREATE TABLE "admin_users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_username_key" ON "admin_users"("username");

-- ---------------------------------------------------------------------------------------------
-- From here on, everything Prisma cannot describe. Written by hand; see docs/modelo-de-datos.md.
-- ---------------------------------------------------------------------------------------------

ALTER TABLE "admin_users"
  ADD CONSTRAINT "admin_users_username_check" CHECK ("username" <> '' AND "username" = lower(btrim("username")));

-- It belongs to no restaurant, so it has no policy: the application sees nothing in it, and has no
-- permission either. Only the owner changes it, and only the two functions below read it.
ALTER TABLE "admin_users" ENABLE ROW LEVEL SECURITY;

-- Sign-in of whoever operates the service: whose active account it is.
CREATE FUNCTION "find_admin_user_by_username"(p_username text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT a.id FROM public.admin_users a WHERE a.username = lower(btrim(p_username)) AND a.active $$;

-- One active account, to check its password and its session. There is no way to list them.
CREATE FUNCTION "read_admin_user"(p_id uuid) RETURNS TABLE ("name" text, "password_hash" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT a.name, a.password_hash FROM public.admin_users a WHERE a.id = p_id AND a.active $$;

REVOKE EXECUTE ON FUNCTION "find_admin_user_by_username"(text), "read_admin_user"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "find_admin_user_by_username"(text), "read_admin_user"(uuid) TO closy_app;

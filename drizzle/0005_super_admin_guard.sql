CREATE TABLE "admin_guard" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"active_count" integer DEFAULT 0 NOT NULL,
	"initialized" boolean DEFAULT false NOT NULL,
	CONSTRAINT "admin_guard_singleton" CHECK ("admin_guard"."id" = 1),
	CONSTRAINT "admin_guard_active_required" CHECK ("admin_guard"."active_count" >= 0 AND (NOT "admin_guard"."initialized" OR "admin_guard"."active_count" > 0))
);
--> statement-breakpoint
INSERT INTO admin_guard (id, active_count, initialized)
SELECT 1, count(*)::int, count(*) > 0 FROM "user"
WHERE role = 'super_admin' AND email_verified AND NOT coalesce(banned, false);
--> statement-breakpoint
CREATE FUNCTION maintain_super_admin_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_active integer := 0;
  new_active integer := 0;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_active := CASE WHEN OLD.role = 'super_admin' AND OLD.email_verified AND NOT coalesce(OLD.banned, false) THEN 1 ELSE 0 END;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_active := CASE WHEN NEW.role = 'super_admin' AND NEW.email_verified AND NOT coalesce(NEW.banned, false) THEN 1 ELSE 0 END;
  END IF;
  IF new_active <> old_active THEN
    -- A single row serializes concurrent removals even across different users.
    -- Its CHECK constraint rolls back any attempt to remove the final owner.
    UPDATE admin_guard SET active_count = active_count + new_active - old_active,
      initialized = initialized OR new_active = 1 WHERE id = 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Super Admin guard is missing'; END IF;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER user_super_admin_guard
AFTER INSERT OR UPDATE OR DELETE ON "user"
FOR EACH ROW EXECUTE FUNCTION maintain_super_admin_guard();
--> statement-breakpoint
CREATE FUNCTION prevent_super_admin_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM admin_guard WHERE initialized) THEN
    RAISE EXCEPTION 'Cannot truncate users after Super Admin initialization';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER user_super_admin_truncate
BEFORE TRUNCATE ON "user"
FOR EACH STATEMENT EXECUTE FUNCTION prevent_super_admin_truncate();
--> statement-breakpoint
-- Discard sessions exposed through the former session-list/impersonation APIs.
DELETE FROM session WHERE impersonated_by IS NOT NULL
  OR user_id IN (SELECT id FROM "user" WHERE role IN ('admin', 'super_admin'));

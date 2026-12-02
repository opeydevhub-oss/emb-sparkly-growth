-- EMB SPARKLY Growth Intelligence
-- Enable row-level security on every application table.
-- No browser-facing policies are added: the browser must use the authenticated
-- server API, which verifies Neon Auth JWTs and checks owner_profiles.
-- Apply only to the development branch first; review before production rollout.

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',
      item.schemaname,
      item.tablename
    );
  END LOOP;
END
$$;

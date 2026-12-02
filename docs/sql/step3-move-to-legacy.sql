-- Step 3: move the 39 existing public tables into schema "legacy". Run as postgres, on database cardichu.
-- All or nothing: if any statement fails, nothing changes. No rows are modified.
\set ON_ERROR_STOP on
\connect cardichu
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'cardichu' THEN RAISE EXCEPTION 'wrong database: %', current_database(); END IF;
  IF (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') <> 39 THEN
    RAISE EXCEPTION 'expected 39 tables in public, found %', (SELECT count(*) FROM pg_tables WHERE schemaname = 'public');
  END IF;
END $$;
CREATE SCHEMA legacy AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA legacy TO cardichu_app;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy', t);
  END LOOP;
END $$;
-- Archive is read-only for the app
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA legacy FROM cardichu_app;
GRANT SELECT ON ALL TABLES IN SCHEMA legacy TO cardichu_app;
SELECT (SELECT count(*) FROM pg_tables WHERE schemaname = 'legacy') AS legacy_tables,
       (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') AS public_tables;
COMMIT;

-- UNDO (only if needed), as postgres:
-- BEGIN;
-- DO $$ DECLARE t text; BEGIN
--   FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'legacy' LOOP
--     EXECUTE format('ALTER TABLE legacy.%I SET SCHEMA public', t);
--   END LOOP; END $$;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cardichu_app;
-- DROP SCHEMA legacy;
-- COMMIT;

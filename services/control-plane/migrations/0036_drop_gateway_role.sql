-- Architecture review B3, decision AR-3 (locksmith-roadmap openspec/decisions.md, supersedes DES-1 (2)):
-- the gateway never gets a database role. It runs outside the VPC with no database credentials and
-- reaches sealed material only through the internal API, as it already does for secret versions.
-- c1 (OAuth connections) reads and writes its sealed token sets and flows through internal routes
-- instead of a `locksmith_gateway` login.
--
-- 0019 created `locksmith_gateway` (LOGIN, with a dev-only password) and granted it the OAuth
-- tables. Nothing on main connects as it. This migration takes every privilege back and drops the
-- role. The OAuth tables stay as they are; their privileges for the internal routes are granted by
-- the migration that adds those routes.
--
-- Idempotent and safe for every way migrations run (A0-4):
--   * The table and function grants were made as `locksmith_owner`, so they are revoked as it.
--   * Dropping a cluster-wide role needs CREATEROLE (and, from Postgres 16, admin on the role). The
--     bootstrap login that ran 0019 has it; a later run that logs in as `locksmith_owner` does not.
--     Then the role is left in place with no table privilege, a notice is raised, and an operator
--     drops it by hand (`DROP ROLE locksmith_gateway`).

SET LOCAL ROLE locksmith_owner;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'locksmith_gateway') THEN
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM locksmith_gateway;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM locksmith_gateway;
        REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM locksmith_gateway;
    END IF;
END
$$;
RESET ROLE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'locksmith_gateway') THEN
        BEGIN
            REVOKE ALL ON SCHEMA public FROM locksmith_gateway;
            DROP ROLE locksmith_gateway;
        EXCEPTION WHEN insufficient_privilege OR dependent_objects_still_exist THEN
            RAISE NOTICE 'locksmith_gateway holds no table privilege but could not be dropped by this login; drop it by hand';
        END;
    END IF;
END
$$;

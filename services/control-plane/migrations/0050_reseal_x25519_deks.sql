-- Re-sealing browser-sealed data keys to post-quantum seal keys.
--
-- A data key sealed in the browser before X-Wing is A0-7 `alg_id` 3 (HPKE with X25519, 100 bytes). A quantum
-- computer could later open it from a copy of this table, so the gateway re-seals each one to its environment's
-- X-Wing seal key (`alg_id` 4, 1188 bytes) and the API stores the new blob in place.
--
-- That is the only change a version may get: the app role may now update `wrapped_dek` and `key_id` (nothing else),
-- and a trigger refuses any update that is not an `alg_id` 3 blob becoming an `alg_id` 4 blob for a `seal:` key. A
-- refused update fails as insufficient privilege (42501), the same as before this migration.
SET LOCAL ROLE locksmith_owner;

CREATE FUNCTION secret_versions_reseal_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.secret_id IS DISTINCT FROM OLD.secret_id
       OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR get_byte(OLD.wrapped_dek, 3) <> 3
       OR octet_length(OLD.wrapped_dek) <> 100
       OR get_byte(NEW.wrapped_dek, 3) <> 4
       OR octet_length(NEW.wrapped_dek) <> 1188
       OR NEW.key_id NOT LIKE 'seal:%' THEN
        RAISE EXCEPTION 'secret versions are append-only; only an X25519-sealed data key may be re-sealed'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER secret_versions_reseal_only BEFORE UPDATE ON secret_versions
    FOR EACH ROW EXECUTE FUNCTION secret_versions_reseal_only();

GRANT UPDATE (wrapped_dek, key_id) ON secret_versions TO locksmith_app;

RESET ROLE;

-- Data rule (AGENTS.md): nothing is deleted for real. A row that leaves a product table is kept in
-- `deleted_rows` until a purge after the retention period.
--
-- A BEFORE DELETE trigger copies the whole row here, so every delete is covered: both servers,
-- the gateway role, and the children a delete removes by ON DELETE CASCADE. The row leaves its
-- own table, so no read or access path can return it by forgetting a filter, and its name is free
-- to reuse.
--
-- `row` is the row as jsonb. Sealed material (`secret_versions.ciphertext`, `wrapped_dek`,
-- `oauth_token_material.ciphertext`) is kept sealed as it was stored; credential hashes stay
-- hashes. No role but the owner can read or change this table: the trigger function is SECURITY
-- DEFINER and nothing is granted to the app or gateway role.
--
-- Not covered, because they are in-flight state and not product data: `oauth_flows` (a sign-in in
-- progress, minutes long) and `audit_stream_cursor` (a position pointer).
SET LOCAL ROLE locksmith_owner;

CREATE TABLE deleted_rows (
    id         uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id     uuid        NOT NULL REFERENCES orgs (id),
    table_name text        NOT NULL,
    row        jsonb       NOT NULL,
    deleted_at timestamptz NOT NULL DEFAULT now()
);
-- The purge walks by age; a restore or an export looks up one org's rows of one table.
CREATE INDEX deleted_rows_org_idx ON deleted_rows (org_id, table_name, deleted_at);
CREATE INDEX deleted_rows_age_idx ON deleted_rows (deleted_at);

ALTER TABLE deleted_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE deleted_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON deleted_rows
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());
-- Only the trigger writes (no role has INSERT). It files the row under the row's own org, which
-- the deleting statement could see only through that table's policy, so a delete with no org
-- bound (a superuser's maintenance) is kept too instead of being refused.
CREATE POLICY keep_insert ON deleted_rows FOR INSERT WITH CHECK (true);

CREATE FUNCTION keep_deleted_row() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
BEGIN
    INSERT INTO deleted_rows (org_id, table_name, row) VALUES (OLD.org_id, TG_TABLE_NAME, to_jsonb(OLD));
    RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION keep_deleted_row() FROM PUBLIC;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'projects', 'environments', 'secrets', 'secret_versions',
        'agents', 'agent_grants', 'agent_sessions', 'agent_budget_usage', 'workload_identities',
        'memberships', 'notification_rules', 'audit_stream_destinations', 'gateway_audit',
        'oauth_connections', 'oauth_connection_grants', 'oauth_token_material'
    ] LOOP
        EXECUTE format(
            'CREATE TRIGGER keep_deleted_row BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION keep_deleted_row()',
            t
        );
    END LOOP;
END
$$;

RESET ROLE;

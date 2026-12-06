-- Give access to many at once, and to whole environments or projects (Give access rework, 2026-12-06).
--
-- * `access_grants.environment_id` may now be NULL: every secret of every environment of the project, environments
--   and secrets added later included. A grant on one key still names its environment. The unique key now leads
--   with the project, so one member holds at most one project-wide grant per project.
-- * `agent_scope_grants`: an agent may relay every secret of one environment, or of every environment of a
--   project, new ones included. The gateway still sees one grant per secret: the internal grants endpoint
--   expands these when it is read, so a secret added later reaches the agent within the gateway's grant cache.
--   `includes_restricted` is set when the giver managed the project (PK-3): otherwise restricted secrets are left
--   out of what the grant reaches. Relay only (a delegate grant carries a scope per secret).
SET LOCAL ROLE locksmith_owner;

ALTER TABLE access_grants ALTER COLUMN environment_id DROP NOT NULL;
ALTER TABLE access_grants
    ADD CONSTRAINT access_grants_key_has_environment CHECK (secret_id IS NULL OR environment_id IS NOT NULL);
ALTER TABLE access_grants DROP CONSTRAINT access_grants_target_key;
ALTER TABLE access_grants
    ADD CONSTRAINT access_grants_target_key
        UNIQUE NULLS NOT DISTINCT (org_id, project_id, environment_id, secret_id, user_id, group_id);

CREATE TABLE agent_scope_grants (
    id                  uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id              uuid        NOT NULL,
    agent_id            uuid        NOT NULL,
    project_id          uuid        NOT NULL,
    -- NULL: every environment of the project, new ones included.
    environment_id      uuid,
    includes_restricted boolean     NOT NULL DEFAULT false,
    -- NULL: until removed. The gateway refuses it at or after this time.
    expires_at          timestamptz,
    reason              text        NOT NULL DEFAULT '' CHECK (length(reason) <= 256),
    created_by          uuid        REFERENCES users (id),
    created_at          timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (org_id, agent_id) REFERENCES agents (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, project_id, environment_id)
        REFERENCES environments (org_id, project_id, id) ON DELETE CASCADE,
    -- One grant per agent and target; giving it again replaces its end and reason.
    CONSTRAINT agent_scope_grants_target_key
        UNIQUE NULLS NOT DISTINCT (org_id, agent_id, project_id, environment_id)
);
CREATE INDEX agent_scope_grants_project_idx ON agent_scope_grants (org_id, project_id);

ALTER TABLE agent_scope_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_scope_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_scope_grants
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON agent_scope_grants TO locksmith_app;

-- Nothing is deleted for real (0028).
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON agent_scope_grants
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

RESET ROLE;

-- Default policies inside grants (owner decisions GP-1 to GP-7, 2026-12-05; design
-- locksmith-roadmap docs/design/groups-and-grant-policies.md).
--
-- * `policy_settings`: a workspace's choice for one built-in policy. No row means the built-in default (every
--   policy ships on). Keys: `protect_production` (people and their agents do not use or write secrets in
--   production-tagged environments unless allowed) and `service_grants_expire` (a grant to a service agent expires
--   after 6 months unless it names its own expiry).
-- * `production_access`: production access given on one project to one member or one group (exactly one of the
--   two), optionally until a time. Given only by the workspace's owners and admins or the project's admins. Group
--   rows are written by the paid build (groups are Team); every build enforces the rows that exist.
-- * `agent_profiles.follows_person`: a person's agent follows that person's access (true), or keeps only the
--   secrets chosen when it connected (false), never more than the person.
SET LOCAL ROLE locksmith_owner;

CREATE TABLE policy_settings (
    org_id     uuid        NOT NULL REFERENCES orgs (id),
    policy_key text        NOT NULL CHECK (policy_key IN ('protect_production', 'service_grants_expire')),
    enabled    boolean     NOT NULL,
    updated_by uuid        REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, policy_key)
);

CREATE TABLE production_access (
    id         uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id     uuid        NOT NULL REFERENCES orgs (id),
    project_id uuid        NOT NULL,
    user_id    uuid,
    group_id   uuid,
    -- NULL: until removed.
    expires_at timestamptz,
    reason     text        NOT NULL DEFAULT '' CHECK (length(reason) <= 256),
    created_by uuid        REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((user_id IS NULL) <> (group_id IS NULL)),
    FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, group_id) REFERENCES groups (org_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX production_access_user_key ON production_access (org_id, project_id, user_id)
    WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX production_access_group_key ON production_access (org_id, project_id, group_id)
    WHERE group_id IS NOT NULL;

ALTER TABLE agent_profiles ADD COLUMN follows_person boolean NOT NULL DEFAULT true;

ALTER TABLE policy_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE production_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE production_access FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON policy_settings
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());
CREATE POLICY tenant_isolation ON production_access
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON policy_settings TO locksmith_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON production_access TO locksmith_app;

-- Nothing is deleted for real (0028).
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON policy_settings
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON production_access
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

RESET ROLE;

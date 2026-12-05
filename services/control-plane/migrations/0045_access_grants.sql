-- Grants for people and groups, and restricted secrets (owner decisions PK-1 to PK-7, 2026-12-05; design
-- locksmith-roadmap docs/design/grants-for-people-and-groups.md).
--
-- * `access_grants`: one key (a secret) or a whole environment given to one member or one group (exactly one of
--   the two), optionally until a time. A grant adds to what a project role gives and never takes away (PK-2): a
--   member outside the project sees only what was granted. `can_write` also lets them write new versions (PK-4).
--   Every agent of the person follows the grant (GP-2). Given only by the workspace's owners and admins or the
--   project's admins (PK-6). Group rows are written by the paid build (groups are Team); every build enforces the
--   rows that exist.
-- * `secrets.restricted`, `environments.restricted`: the project role alone no longer reaches the secret (or every
--   secret of the environment); only the workspace's owners and admins, the project's admins and grant holders
--   do (PK-3). Off by default. Names stay visible to the project.
SET LOCAL ROLE locksmith_owner;

CREATE TABLE access_grants (
    id             uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id         uuid        NOT NULL REFERENCES orgs (id),
    project_id     uuid        NOT NULL,
    environment_id uuid        NOT NULL,
    -- NULL: every secret of the environment, new ones included.
    secret_id      uuid,
    user_id        uuid,
    group_id       uuid,
    can_write      boolean     NOT NULL DEFAULT false,
    -- NULL: until removed.
    expires_at     timestamptz,
    reason         text        NOT NULL DEFAULT '' CHECK (length(reason) <= 256),
    created_by     uuid        REFERENCES users (id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK ((user_id IS NULL) <> (group_id IS NULL)),
    FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, project_id, environment_id)
        REFERENCES environments (org_id, project_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, secret_id) REFERENCES secrets (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, group_id) REFERENCES groups (org_id, id) ON DELETE CASCADE,
    -- One grant per subject and target; giving it again replaces it.
    CONSTRAINT access_grants_target_key
        UNIQUE NULLS NOT DISTINCT (org_id, environment_id, secret_id, user_id, group_id)
);
CREATE INDEX access_grants_user_idx ON access_grants (org_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX access_grants_group_idx ON access_grants (org_id, group_id) WHERE group_id IS NOT NULL;
CREATE INDEX access_grants_project_idx ON access_grants (org_id, project_id);
CREATE INDEX access_grants_secret_idx ON access_grants (org_id, secret_id) WHERE secret_id IS NOT NULL;

ALTER TABLE secrets ADD COLUMN restricted boolean NOT NULL DEFAULT false;
ALTER TABLE environments ADD COLUMN restricted boolean NOT NULL DEFAULT false;

ALTER TABLE access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_grants FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON access_grants
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON access_grants TO locksmith_app;

-- Nothing is deleted for real (0028).
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON access_grants
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

RESET ROLE;

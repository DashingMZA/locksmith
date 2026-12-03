-- Groups and project roles (Team plan; thread "Build groups and project roles", 2026-12-03).
--
-- The schema is shared by every build, like `audit_stream_destinations` (0018); the code that writes these tables
-- is paid and lives in locksmith-cloud. The open API reads nothing here: its project access seam gives every member
-- the whole workspace, as before.
--
-- * `groups`: a named set of a workspace's members.
-- * `group_members`: who is in a group. A row points at the person's membership, so removing someone from the
--   workspace removes them from its groups (ON DELETE CASCADE, and the trigger keeps the removed rows).
-- * `project_members`: a role on one project, given to one member or to one group (exactly one of the two).
--   Roles: `admin` manages the project's members, environments and secrets; `developer` adds and changes
--   secrets; `viewer` sees names and history, never values. Workspace owners and admins hold `admin` on every
--   project without a row. Deleting the project, the group or the membership removes the row.
--
-- Every foreign key carries org_id, so a row can never name another workspace's project, group or member.
SET LOCAL ROLE locksmith_owner;

CREATE TABLE groups (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id      uuid        NOT NULL REFERENCES orgs (id),
    name        text        NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 64),
    description text        NOT NULL DEFAULT '' CHECK (length(description) <= 256),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, id),
    UNIQUE (org_id, name)
);

CREATE TABLE group_members (
    id         uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id     uuid        NOT NULL REFERENCES orgs (id),
    group_id   uuid        NOT NULL,
    user_id    uuid        NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (org_id, group_id) REFERENCES groups (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE,
    UNIQUE (org_id, group_id, user_id)
);
CREATE INDEX group_members_user_idx ON group_members (org_id, user_id);

CREATE TABLE project_members (
    id         uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id     uuid        NOT NULL REFERENCES orgs (id),
    project_id uuid        NOT NULL,
    user_id    uuid,
    group_id   uuid,
    role       text        NOT NULL CHECK (role IN ('admin', 'developer', 'viewer')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((user_id IS NULL) <> (group_id IS NULL)),
    FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, group_id) REFERENCES groups (org_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX project_members_user_key ON project_members (org_id, project_id, user_id)
    WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX project_members_group_key ON project_members (org_id, project_id, group_id)
    WHERE group_id IS NOT NULL;
CREATE INDEX project_members_user_idx ON project_members (org_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX project_members_group_idx ON project_members (org_id, group_id) WHERE group_id IS NOT NULL;

ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE groups FORCE ROW LEVEL SECURITY;
ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_members FORCE ROW LEVEL SECURITY;
ALTER TABLE project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_members FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON groups
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());
CREATE POLICY tenant_isolation ON group_members
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());
CREATE POLICY tenant_isolation ON project_members
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON groups TO locksmith_app;
GRANT SELECT, INSERT, DELETE ON group_members TO locksmith_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_members TO locksmith_app;

-- Nothing is deleted for real (0028): removed rows, cascaded ones included, are kept until the purge.
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON groups
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON group_members
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON project_members
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

RESET ROLE;

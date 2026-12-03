-- Environments the Doppler way (owner decision, 2026-12-02).
--
-- 1. Production is a tag on an environment, not "the last one". Existing environments named production get it.
-- 2. A workspace keeps the list of environments a new project starts with. A project copies it when it is created;
--    a later change to the list leaves existing projects alone. A workspace with no rows uses the built-in list
--    (development, staging, production), so nothing needs seeding.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE environments ADD COLUMN production boolean NOT NULL DEFAULT false;

-- `environments` is FORCE'd and the migration role has no tenant bound, so lift FORCE for this one statement and
-- restore it (same transaction, so it is never observable), as 0031 does.
ALTER TABLE environments NO FORCE ROW LEVEL SECURITY;
UPDATE environments SET production = true WHERE name = 'production';
ALTER TABLE environments FORCE ROW LEVEL SECURITY;

CREATE TABLE default_environments (
    id         uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id     uuid        NOT NULL REFERENCES orgs (id),
    name       text        NOT NULL CHECK (btrim(name) <> ''),
    production boolean     NOT NULL DEFAULT false,
    -- The order a new project gets them in (its environments are then created in this order).
    position   integer     NOT NULL CHECK (position >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, name),
    UNIQUE (org_id, position)
);

ALTER TABLE default_environments ENABLE ROW LEVEL SECURITY;
ALTER TABLE default_environments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON default_environments
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

-- The list is replaced as a whole: the old rows are deleted (and kept in deleted_rows), the new ones inserted.
GRANT SELECT, INSERT, DELETE ON default_environments TO locksmith_app;

CREATE TRIGGER keep_deleted_row BEFORE DELETE ON default_environments
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

RESET ROLE;

-- Every project starts with development, staging and production (the API creates them with the project).
-- Backfill: a project made before that, with no environment at all, gets the same three now.
-- `projects` and `environments` are FORCE'd and the migration role has no tenant bound, so lift FORCE for this
-- one statement and restore it (same transaction, so it is never observable), as 0023 does.
ALTER TABLE projects NO FORCE ROW LEVEL SECURITY;
ALTER TABLE environments NO FORCE ROW LEVEL SECURITY;
INSERT INTO environments (org_id, project_id, name)
    SELECT p.org_id, p.id, e.name
    FROM projects p
    CROSS JOIN (VALUES (1, 'development'), (2, 'staging'), (3, 'production')) AS e (n, name)
    WHERE NOT EXISTS (SELECT 1 FROM environments x WHERE x.org_id = p.org_id AND x.project_id = p.id)
    ORDER BY p.id, e.n;
ALTER TABLE environments FORCE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;

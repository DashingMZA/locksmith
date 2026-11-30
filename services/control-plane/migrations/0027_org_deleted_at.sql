-- Soft delete for organizations (owner decision, 2026-11-30): nothing in Locksmith is deleted for
-- real at first. Deleting an organization sets `deleted_at`; from then on no request can act in it
-- (both API servers refuse to bind a deleted organization, with the same 404 as one that does not
-- exist), while every row it owns and its audit ledger stay as they were. The data is removed
-- permanently only after the retention period that regulations require, by a purge that is a
-- later change; `deleted_at` is what that purge will key on.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE orgs ADD COLUMN deleted_at timestamptz;

-- The app role already has UPDATE on orgs (0002). It never clears the mark: there is no undelete.
-- Finding the organizations due for the purge.
CREATE INDEX orgs_deleted_idx ON orgs (deleted_at) WHERE deleted_at IS NOT NULL;

RESET ROLE;

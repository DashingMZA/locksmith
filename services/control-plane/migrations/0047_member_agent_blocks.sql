-- Blocking a person's agents (owner decision 2026-12-05, "keep blocked agents blocked after reauth").
--
-- A block on one agent (`agents.blocked_until`, 0041) stops that agent only: the person could connect their client
-- again from the Connect page and get a new, unblocked agent. A block on the person in the workspace covers every
-- agent they connected, and the Connect page refuses to make a new one, while `agents_blocked_until` is in the
-- future. `infinity` means until an owner or admin unblocks them. The person keeps their console access.
--
-- * `agents_blocked_by`: who set the block (an owner or admin). NULL with no block, or for a block set with the dev
--   header.
--
-- The block lives on the membership: removing the person from the workspace already ends every agent of theirs.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE memberships ADD COLUMN agents_blocked_until timestamptz;
ALTER TABLE memberships ADD COLUMN agents_blocked_by uuid REFERENCES users (id);

GRANT UPDATE (agents_blocked_until, agents_blocked_by) ON memberships TO locksmith_app;

RESET ROLE;

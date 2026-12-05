-- Who manages an agent (owner decision 2026-12-05, roles and capabilities):
--
-- * `created_by`: the person who registered the agent with `POST /v1/agents`. With the person who connected a
--   person's agent (`agent_profiles.connected_by`), they are the agent's own people: they may delete it, reset its
--   enrollment secret, block it and end its sessions. Workspace owners and admins may do so for every agent. NULL for
--   agents registered before this migration and for the dev org header (no person).
-- * `blocked_by`: who set the current block. A member unblocks only a block they set themselves, so an owner's or
--   admin's block cannot be lifted by the agent's person. NULL with no block, or for a block set with the dev header.
ALTER TABLE agents ADD COLUMN created_by uuid REFERENCES users (id);
ALTER TABLE agents ADD COLUMN blocked_by uuid REFERENCES users (id);

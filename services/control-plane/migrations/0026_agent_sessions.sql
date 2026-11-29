-- T8 design decisions 1 and 3: live agent sessions as the gateway reports them, and the org-wide
-- pause.
--
-- `agent_sessions` has one row per session a gateway opened for an agent. `token_jti` is the agent
-- token's `jti` claim, the key between a session and the token the gateway sees; revoking a
-- session revokes that `jti`. The gateway heartbeats `last_seen_at`; a session is live while it is
-- not revoked and was seen within the last 15 seconds. `kind` and `slug` name what the session is
-- for (the binding's kind and name), as the gateway sends them: the set is the gateway's, so
-- neither is enumerated here. Ids and times only: no token, secret or call content.
--
-- `orgs.agents_paused` stops every agent of the org, new ones included, until it is cleared.
SET LOCAL ROLE locksmith_owner;

CREATE TABLE agent_sessions (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id       uuid        NOT NULL REFERENCES orgs (id),
    agent_id     uuid        NOT NULL,
    token_jti    uuid        NOT NULL,
    kind         text        NOT NULL CHECK (btrim(kind) <> '' AND length(kind) <= 32),
    slug         text        NOT NULL CHECK (btrim(slug) <> '' AND length(slug) <= 128),
    started_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    revoked_at   timestamptz,
    -- Keyset pagination, and the target of any composite reference that must stay inside the org.
    UNIQUE (org_id, id),
    FOREIGN KEY (org_id, agent_id) REFERENCES agents (org_id, id) ON DELETE CASCADE
);
-- The console lists an org's live sessions newest first; the grant refresh reads revoked `jti`s.
CREATE INDEX agent_sessions_live_idx ON agent_sessions (org_id, last_seen_at DESC);
CREATE INDEX agent_sessions_jti_idx ON agent_sessions (org_id, token_jti);

ALTER TABLE agent_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_sessions
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

-- A session is opened, heartbeaten, revoked and, once closed, deleted; nothing else changes.
GRANT SELECT, INSERT, DELETE ON agent_sessions TO locksmith_app;
GRANT UPDATE (last_seen_at, revoked_at) ON agent_sessions TO locksmith_app;

-- The app role already has UPDATE on orgs (0002).
ALTER TABLE orgs ADD COLUMN agents_paused boolean NOT NULL DEFAULT false;

RESET ROLE;

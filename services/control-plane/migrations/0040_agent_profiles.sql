-- What Locksmith knows about each agent, for the console's Agents page: whose agent it is, the client and runtime
-- it runs in, and where and how much it is used.
--
-- One row per agent, filled as the agent is seen:
--
-- * Connect (the console's Allow page, NestJS): `connected_by` is the person who approved the client. An agent
--   with a person is that person's agent; an agent without one is a service agent (an enrollment secret or a
--   workload identity). `connect_*` are what the person's browser sent at that moment: its timezone, its
--   User-Agent, its address as the API saw it, and the city and country a CDN in front of the API derived from
--   that address (CloudFront's viewer headers, when they are forwarded).
-- * Registration (RFC 7591, as the client described itself; NestJS at the same moment): `oauth_*`.
-- * MCP `initialize` (the gateway, through `POST /internal/v1/mcp/agent-clients`): `mcp_*`, the client's
--   `clientInfo` (name, title, version, website), the protocol version, the names of the capabilities it declared, and
--   the User-Agent and address the gateway saw.
-- * Gateway use (the heartbeat, `POST /internal/v1/agent-sessions`): `first_seen_at`, `last_seen_at`, `calls`
--   and the last address and User-Agent.
--
-- Never a token, a secret value or call content. Addresses and User-Agents are personal data: the API shows them
-- to workspace owners and admins only. Every text is capped and control characters are stripped before a write.
SET LOCAL ROLE locksmith_owner;

CREATE TABLE agent_profiles (
    org_id                 uuid        NOT NULL REFERENCES orgs (id),
    agent_id               uuid        NOT NULL,
    connected_by           uuid        REFERENCES users (id),
    connected_at           timestamptz,
    connect_timezone       text        CHECK (length(connect_timezone) <= 64),
    connect_user_agent     text        CHECK (length(connect_user_agent) <= 512),
    connect_ip             text        CHECK (length(connect_ip) <= 64),
    connect_location       text        CHECK (length(connect_location) <= 128),
    oauth_client_name      text        CHECK (length(oauth_client_name) <= 200),
    oauth_client_uri       text        CHECK (length(oauth_client_uri) <= 512),
    oauth_software_id      text        CHECK (length(oauth_software_id) <= 200),
    oauth_software_version text        CHECK (length(oauth_software_version) <= 64),
    oauth_redirect_uri     text        CHECK (length(oauth_redirect_uri) <= 2048),
    mcp_client_name        text        CHECK (length(mcp_client_name) <= 200),
    mcp_client_title       text        CHECK (length(mcp_client_title) <= 200),
    mcp_client_version     text        CHECK (length(mcp_client_version) <= 64),
    mcp_client_website     text        CHECK (length(mcp_client_website) <= 512),
    mcp_protocol_version   text        CHECK (length(mcp_protocol_version) <= 32),
    mcp_capabilities       text[]      NOT NULL DEFAULT '{}' CHECK (cardinality(mcp_capabilities) <= 16),
    mcp_user_agent         text        CHECK (length(mcp_user_agent) <= 512),
    mcp_ip                 text        CHECK (length(mcp_ip) <= 64),
    mcp_initialized_at     timestamptz,
    first_seen_at          timestamptz,
    last_seen_at           timestamptz,
    calls                  bigint      NOT NULL DEFAULT 0 CHECK (calls >= 0),
    last_ip                text        CHECK (length(last_ip) <= 64),
    last_user_agent        text        CHECK (length(last_user_agent) <= 512),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, agent_id),
    FOREIGN KEY (org_id, agent_id) REFERENCES agents (org_id, id) ON DELETE CASCADE
);

ALTER TABLE agent_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_profiles
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON agent_profiles TO locksmith_app;

-- Nothing is deleted for real (0028): a profile that goes with its agent is kept until the purge.
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON agent_profiles
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

-- Per session: how many calls the gateway counted, and the address and User-Agent it last saw.
ALTER TABLE agent_sessions
    ADD COLUMN calls      bigint NOT NULL DEFAULT 0 CHECK (calls >= 0),
    ADD COLUMN ip         text   CHECK (length(ip) <= 64),
    ADD COLUMN user_agent text   CHECK (length(user_agent) <= 512);
GRANT UPDATE (calls, ip, user_agent) ON agent_sessions TO locksmith_app;

RESET ROLE;

-- Secret sharing by link (owner decision 2026-12-06: Share also works on a saved secret; the gateway re-wraps).
--
-- A share hands one value to someone through a link that expires and counts its views. The link carries a 32-byte
-- link key after `#`, which no server sees. The row holds only:
-- * `lookup_hash`: SHA-256 of the lookup the open page sends (itself a hash of the link key), to find the share;
-- * `link_public_key`: the link key's X-Wing (hybrid post-quantum) public half;
-- * `ciphertext` and `wrapped_dek`: the value's A0-7 ciphertext and its data key sealed with HPKE to the link key.
--
-- A pasted value is sealed in the browser (`bind_id` is an id the browser chose, version 1). A saved secret's
-- current version is shared as stored (`bind_id` is the secret, `version` its version): `wrapped_dek` stays NULL
-- until the gateway has opened the version's data key and sealed it to the link key, and a share without one does
-- not open. Deleting the secret takes its shares with it.
--
-- Opening by link (`app.share_lookup`, hex): exactly the share with that lookup is visible and may count a view,
-- whatever org is bound, like an invite by its hash (0023).
SET LOCAL ROLE locksmith_owner;

CREATE TABLE secret_shares (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id          uuid        NOT NULL REFERENCES orgs (id),
    lookup_hash     bytea       NOT NULL UNIQUE CHECK (octet_length(lookup_hash) = 32),
    label           text        NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
    -- A saved secret: all three set. A pasted value: none.
    project_id      uuid,
    environment_id  uuid,
    secret_id       uuid,
    bind_id         uuid        NOT NULL,
    version         integer     NOT NULL CHECK (version >= 1),
    link_public_key bytea       NOT NULL CHECK (octet_length(link_public_key) = 1216),
    ciphertext      bytea       NOT NULL CHECK (octet_length(ciphertext) BETWEEN 48 AND 1048576),
    -- HPKE (alg_id 3) blob: header 20, enc 32, sealed key 32, tag 16.
    wrapped_dek     bytea       CHECK (wrapped_dek IS NULL OR octet_length(wrapped_dek) = 1188),
    max_views       integer     NOT NULL CHECK (max_views BETWEEN 1 AND 100),
    views           integer     NOT NULL DEFAULT 0 CHECK (views BETWEEN 0 AND max_views),
    expires_at      timestamptz NOT NULL,
    revoked_at      timestamptz,
    created_by      uuid        REFERENCES users (id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK ((secret_id IS NULL) = (project_id IS NULL) AND (secret_id IS NULL) = (environment_id IS NULL)),
    CHECK (secret_id IS NULL OR bind_id = secret_id),
    CHECK (secret_id IS NOT NULL OR (version = 1 AND wrapped_dek IS NOT NULL)),
    FOREIGN KEY (org_id, project_id, environment_id)
        REFERENCES environments (org_id, project_id, id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, secret_id) REFERENCES secrets (org_id, id) ON DELETE CASCADE
);
CREATE INDEX secret_shares_org_idx ON secret_shares (org_id, created_at DESC);
CREATE INDEX secret_shares_secret_idx ON secret_shares (org_id, secret_id) WHERE secret_id IS NOT NULL;

ALTER TABLE secret_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE secret_shares FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON secret_shares
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());
CREATE POLICY open_by_lookup ON secret_shares FOR SELECT
    USING (lookup_hash = decode(NULLIF(current_setting('app.share_lookup', true), ''), 'hex'));
CREATE POLICY view_by_lookup ON secret_shares FOR UPDATE
    USING (
        lookup_hash = decode(NULLIF(current_setting('app.share_lookup', true), ''), 'hex')
        AND revoked_at IS NULL AND wrapped_dek IS NOT NULL AND expires_at > now() AND views < max_views
    )
    WITH CHECK (lookup_hash = decode(NULLIF(current_setting('app.share_lookup', true), ''), 'hex'));

-- Created, listed, opened (a view counted), re-wrapped once and revoked; never re-pointed. Deleted only with
-- their secret.
GRANT SELECT, INSERT, DELETE ON secret_shares TO locksmith_app;
GRANT UPDATE (wrapped_dek, views, revoked_at) ON secret_shares TO locksmith_app;

-- Nothing is deleted for real (0028).
CREATE TRIGGER keep_deleted_row BEFORE DELETE ON secret_shares
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

RESET ROLE;

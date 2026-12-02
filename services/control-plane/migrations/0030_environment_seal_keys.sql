-- T7 design decisions 1, 2 and 5: an environment seal key, so a client seals a value to the environment and the
-- server only ever stores ciphertext.
--
-- One X25519 key pair per environment. The Rust core generates it, wraps the private half with the KMS (only a
-- credential that may unwrap, the gateway's, can open it) and signs (org, environment, key id, public key) with its
-- seal-signing key; the control plane stores what the core returns and never holds the private half. `id` is the
-- key id in the A0-7 header of every DEK sealed to it. Old keys stay `retired` so versions sealed to them still
-- open; at most one key per environment is `active`.
--
-- An HPKE-wrapped DEK (alg_id 3) is exactly header(20) || enc(32) || ct(32) || tag(16) = 100 bytes.
SET LOCAL ROLE locksmith_owner;

CREATE TABLE environment_seal_keys (
    id                  uuid        PRIMARY KEY DEFAULT uuidv7(),
    org_id              uuid        NOT NULL REFERENCES orgs (id),
    project_id          uuid        NOT NULL,
    environment_id      uuid        NOT NULL,
    public_key          bytea       NOT NULL CHECK (octet_length(public_key) = 32),
    -- The private key wrapped by the KMS (A0-7 `dek-wrap` blob): never the key itself.
    wrapped_private_key bytea       NOT NULL CHECK (octet_length(wrapped_private_key) BETWEEN 21 AND 1044),
    wrap_key_id         text        NOT NULL CHECK (btrim(wrap_key_id) <> ''),
    -- Ed25519 over the seal-key message (`ls_envelope::seal_key_message`), by the key named in signing_key_id.
    signature           bytea       NOT NULL CHECK (octet_length(signature) = 64),
    signing_key_id      text        NOT NULL CHECK (btrim(signing_key_id) <> ''),
    status              text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
    created_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (org_id, id),
    FOREIGN KEY (org_id, project_id, environment_id) REFERENCES environments (org_id, project_id, id)
        ON DELETE CASCADE
);
CREATE UNIQUE INDEX environment_seal_keys_one_active
    ON environment_seal_keys (org_id, environment_id) WHERE status = 'active';

ALTER TABLE environment_seal_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE environment_seal_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON environment_seal_keys
    USING (org_id = current_org_id())
    WITH CHECK (org_id = current_org_id());

GRANT SELECT, INSERT, DELETE ON environment_seal_keys TO locksmith_app;
GRANT UPDATE (status) ON environment_seal_keys TO locksmith_app;

CREATE TRIGGER keep_deleted_row BEFORE DELETE ON environment_seal_keys
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_row();

ALTER TABLE secret_versions DROP CONSTRAINT secret_versions_wrapped_dek_check;
ALTER TABLE secret_versions ADD CONSTRAINT secret_versions_wrapped_dek_check CHECK (
    octet_length(wrapped_dek) = 80
    OR (get_byte(wrapped_dek, 3) = 2 AND octet_length(wrapped_dek) BETWEEN 21 AND 1044)
    OR (get_byte(wrapped_dek, 3) = 3 AND octet_length(wrapped_dek) = 100)
);

RESET ROLE;

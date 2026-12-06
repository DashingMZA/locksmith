-- Post-quantum seal keys: X-Wing environment seal keys and their hybrid signature.
--
-- Every seal key the core makes from now on is an X-Wing key (ML-KEM-768 + X25519, the hybrid post-quantum KEM):
-- a 1216-byte public key, signed with Ed25519 and ML-DSA-65 together (64 + 3309 = 3373 bytes). A data key sealed
-- to one is A0-7 `alg_id` 4: header(20) || enc(1120) || ct(32) || tag(16) = 1188 bytes. The private half is still
-- a 32-byte secret (the X-Wing seed), so `wrapped_private_key` keeps its sizes.
--
-- X25519 keys (32-byte public key, Ed25519-only signature) and `alg_id` 3 data keys stay valid so stored versions
-- keep opening; the API retires an environment's X25519 key and asks the core for an X-Wing key on the next read
-- of its seal key, and clients refuse to seal to an X25519 key.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE environment_seal_keys DROP CONSTRAINT environment_seal_keys_public_key_check;
ALTER TABLE environment_seal_keys ADD CONSTRAINT environment_seal_keys_public_key_check
    CHECK (octet_length(public_key) IN (32, 1216));
ALTER TABLE environment_seal_keys DROP CONSTRAINT environment_seal_keys_signature_check;
ALTER TABLE environment_seal_keys ADD CONSTRAINT environment_seal_keys_signature_check
    CHECK (octet_length(signature) IN (64, 3373));

ALTER TABLE secret_versions DROP CONSTRAINT secret_versions_wrapped_dek_check;
ALTER TABLE secret_versions ADD CONSTRAINT secret_versions_wrapped_dek_check CHECK (
    octet_length(wrapped_dek) = 80
    OR (get_byte(wrapped_dek, 3) = 2 AND octet_length(wrapped_dek) BETWEEN 21 AND 1044)
    OR (get_byte(wrapped_dek, 3) = 3 AND octet_length(wrapped_dek) = 100)
    OR (get_byte(wrapped_dek, 3) = 4 AND octet_length(wrapped_dek) = 1188)
);

RESET ROLE;

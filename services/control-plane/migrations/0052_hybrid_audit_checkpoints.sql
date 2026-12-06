-- Post-quantum audit checkpoints.
--
-- A checkpoint signed with Ed25519 alone could be forged by whoever later has a quantum computer and the public key.
-- A hybrid checkpoint carries Ed25519 from the KMS followed by ML-DSA-65 (64 + 3309 = 3373 bytes) under a key id
-- `<transit key>:<version>+ml-dsa-65:<id>`; a verifier trusts it only when both verify. Ed25519-only checkpoints
-- (64 bytes) stay valid: every checkpoint covers the whole chain, so the first hybrid one protects all before it.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE audit_checkpoints DROP CONSTRAINT audit_checkpoints_signature_check;
ALTER TABLE audit_checkpoints ADD CONSTRAINT audit_checkpoints_signature_check
    CHECK (length(signature) IN (64, 3373));

RESET ROLE;

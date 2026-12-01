-- AWS KMS wrapped data keys (the cloud key store). An AWS KMS wrap keeps the A0-7 `dek-wrap` header
-- with alg_id 2, followed by the opaque KMS ciphertext blob, which is longer than 60 bytes and has no
-- fixed length (at most 1024 bytes are accepted). Transit wraps (alg_id 1) stay exactly 80 bytes.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE secret_versions DROP CONSTRAINT secret_versions_wrapped_dek_check;
ALTER TABLE secret_versions ADD CONSTRAINT secret_versions_wrapped_dek_check CHECK (
    octet_length(wrapped_dek) = 80
    OR (get_byte(wrapped_dek, 3) = 2 AND octet_length(wrapped_dek) BETWEEN 21 AND 1044)
);

RESET ROLE;

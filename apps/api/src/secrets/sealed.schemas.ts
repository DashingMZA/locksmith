import { z } from "zod";

/**
 * An environment's seal key (t7 decision 1): the public half and the core's Ed25519 signature over
 * (org, environment, key id, public key). A client checks the signature against its pinned verifying key before
 * sealing anything to `public_key`. Public data only: the wrapped private key is never returned.
 */
export const SealKey = z.object({
  key_id: z.string(),
  org_id: z.string(),
  environment_id: z.string(),
  /** X25519 public key, 32 bytes, base64. */
  public_key: z.string(),
  /** Ed25519 signature, 64 bytes, base64. */
  signature: z.string(),
  signing_key_id: z.string(),
});
export type SealKey = z.infer<typeof SealKey>;

/**
 * A version sealed in the browser (t7 decision 3): the A0-7 payload under a fresh data key, and that data key sealed
 * with HPKE to the environment's seal key. The server never sees the value or the data key.
 */
export const NewSealedVersion = z.strictObject({
  /** Must be the next version (the secret's `version_count` + 1); the AEAD binds it, so it is fixed before sealing. */
  version: z.number().int().min(1).max(2147483647),
  /** The seal key the data key was sealed to (`SealKey.key_id`). */
  key_id: z.string(),
  /** A0-7 `secret-payload` blob, base64. */
  ciphertext: z.string().max(100_000),
  /** A0-7 `dek-wrap` blob with alg_id 3 (HPKE), 100 bytes, base64. */
  wrapped_dek: z.string().max(200),
  /**
   * A known service the client detected from the value's prefix before sealing (GW-2), by its catalog id. The secret
   * gets that service's relay binding unless it already has one a person or a first use set. Never the value.
   */
  service: z.string().max(32).optional(),
});
export type NewSealedVersion = z.infer<typeof NewSealedVersion>;

export const SealKeyParams = z.object({ project_id: z.string(), environment_id: z.string() });

// Seals a secret value in the browser (t7 design decision 4), so the API only ever receives ciphertext.
// The crypto is ls-envelope compiled to WebAssembly (`crates/ls-seal-wasm`, rebuilt by `scripts/seal-wasm.sh`);
// this file only converts ids and base64 and checks the key belongs to the environment being written.
// Nothing here logs, stores or returns the value.
import init, { seal as sealWasm } from "../wasm/ls_seal_wasm.js";

/** An environment seal key as the API returns it (`GET .../seal-key`). Public data only. */
export interface SealKey {
  key_id: string;
  org_id: string;
  environment_id: string;
  /** X-Wing (ML-KEM-768 + X25519) public key, 1216 bytes, base64. */
  public_key: string;
  /** Hybrid Ed25519 + ML-DSA-65 signature over (org, environment, key id, public key), 3373 bytes, base64. */
  signature: string;
}

/** What `POST .../sealed-versions` takes besides `version` and `key_id`. Safe to send. */
export interface SealedValue {
  ciphertext: string;
  wrapped_dek: string;
}

export interface SealInput {
  /** The value to seal. The caller clears its own copy (the input field) right after. */
  value: string;
  /** The pinned hybrid verifying key of the seal-key signer (Ed25519 then ML-DSA-65, 1984 bytes), base64. Never taken
   * from the API. */
  verifyingKey: string;
  key: SealKey;
  /** The environment the caller is writing to: the key must be this environment's. */
  environmentId: string;
  secretId: string;
  /** The version being written: the secret's `version_count` + 1. */
  version: number;
}

let ready: Promise<unknown> | undefined;

/**
 * Load the WebAssembly module once. In a browser the default fetches the `.wasm` next to the glue (Vite serves and
 * fingerprints it); tests in Node pass the bytes.
 */
export function initSeal(source?: BufferSource | URL | string): Promise<unknown> {
  ready ??= init(source === undefined ? undefined : { module_or_path: source });
  return ready;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidBytes(id: string): Uint8Array {
  if (!UUID.test(id)) throw new Error("not a UUID");
  const hex = id.replace(/-/g, "");
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toB64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!);
  return btoa(s);
}

/**
 * Seal `value` for one version. Throws, and seals nothing, when the key is not the target environment's or its
 * signature does not verify under the pinned verifying key (a server that serves its own key gets nothing).
 */
export async function sealValue(input: SealInput): Promise<SealedValue> {
  await initSeal();
  if (input.key.environment_id.toLowerCase() !== input.environmentId.toLowerCase())
    throw new Error("the seal key belongs to another environment");
  if (!Number.isInteger(input.version) || input.version < 1) throw new Error("the version must be 1 or more");
  const sealed = sealWasm(
    input.value,
    fromB64(input.verifyingKey),
    uuidBytes(input.key.org_id),
    uuidBytes(input.environmentId),
    uuidBytes(input.secretId),
    input.version,
    uuidBytes(input.key.key_id),
    fromB64(input.key.public_key),
    fromB64(input.key.signature),
  );
  try {
    return { ciphertext: toB64(sealed.ciphertext), wrapped_dek: toB64(sealed.wrappedDek) };
  } finally {
    sealed.free();
  }
}

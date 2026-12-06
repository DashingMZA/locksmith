import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { initSeal, newShareLink, openShare, sealShare, sealValue, shareLookup, type SealKey } from "./index";

// The signer and ids of vector "sequential" in crates/ls-envelope/vectors/seal-key-sig-v1.json.
const vectors = JSON.parse(
  readFileSync(new URL("../../../crates/ls-envelope/vectors/seal-key-sig-v1.json", import.meta.url), "utf8"),
) as { vectors: Record<string, string>[] };
const v = vectors.vectors[0]!;
const hex = (h: string) => Buffer.from(h, "hex");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const uuid = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
const SECRET = "0192f0a0-0000-7000-8000-0000000000c1";

const key: SealKey = {
  key_id: uuid(v.key_id!),
  org_id: uuid(v.org_id!),
  environment_id: uuid(v.environment_id!),
  public_key: b64(hex(v.public_key!)),
  signature: b64(hex(v.signature!)),
};
const input = {
  value: "canary-seal-7c1e",
  verifyingKey: b64(hex(v.vk_g!)),
  key,
  environmentId: key.environment_id,
  secretId: SECRET,
  version: 1,
};

/** The seal-key message (`ls_envelope::seal_key_message`): each field a big-endian u16 length, then its bytes. */
function message(fields: Buffer[]): Buffer {
  return Buffer.concat(
    fields.flatMap((f) => {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(f.length);
      return [len, f];
    }),
  );
}

beforeAll(async () => {
  await initSeal(readFileSync(new URL("../wasm/ls_seal_wasm_bg.wasm", import.meta.url)));
});

describe("sealValue", () => {
  it("returns an A0-7 payload and a 100-byte HPKE-sealed data key for a key the pinned signer signed", async () => {
    const out = await sealValue(input);
    const ct = Buffer.from(out.ciphertext, "base64");
    const wd = Buffer.from(out.wrapped_dek, "base64");
    expect([...ct.subarray(0, 4)]).toEqual([0x4c, 0x53, 1, 1]);
    expect(ct.length).toBe(48 + input.value.length);
    expect([...wd.subarray(0, 4)]).toEqual([0x4c, 0x53, 1, 3]);
    expect(wd.subarray(4, 20).toString("hex")).toBe(v.key_id);
    expect(wd.length).toBe(100);
    expect(JSON.stringify(out)).not.toContain(input.value);
    expect(ct.includes(Buffer.from(input.value))).toBe(false);
    // Fresh data key and ephemeral key every time.
    expect((await sealValue(input)).wrapped_dek).not.toBe(out.wrapped_dek);
  });

  it("seals nothing for a key the pinned signer did not sign, or another environment's key", async () => {
    const forged = { ...key, public_key: b64(Buffer.alloc(32, 7)) };
    await expect(sealValue({ ...input, key: forged })).rejects.toThrow(/not signed/);
    await expect(sealValue({ ...input, verifyingKey: b64(Buffer.alloc(32, 1)) })).rejects.toThrow();
    // A signed key, but the server says it is for another environment than the one being written.
    await expect(sealValue({ ...input, environmentId: SECRET })).rejects.toThrow(/another environment/);
    await expect(sealValue({ ...input, value: "" })).rejects.toThrow(/empty/);
    await expect(sealValue({ ...input, version: 0 })).rejects.toThrow();
  });

  // `GEN_SEAL_VECTOR=1 npx vitest run` writes crates/ls-envelope/vectors/browser-sealed-v1.json: a value sealed by
  // this WebAssembly build to a fresh X25519 key, which ls-envelope's test opens natively (the cross-language check).
  it.runIf(process.env["GEN_SEAL_VECTOR"])("writes the browser-sealed vector", async () => {
    const x = generateKeyPairSync("x25519");
    const pub = Buffer.from(x.publicKey.export({ format: "jwk" }).x!, "base64url");
    const priv = Buffer.from(x.privateKey.export({ format: "jwk" }).d!, "base64url");
    const signer = createPrivateKey({
      key: Buffer.concat([hex("302e020100300506032b657004220420"), hex(v.signing_seed!)]),
      format: "der",
      type: "pkcs8",
    });
    const msg = message([
      Buffer.from("locksmith.seal-key.v1"),
      hex(v.org_id!),
      hex(v.environment_id!),
      hex(v.key_id!),
      pub,
    ]);
    const signed = { ...key, public_key: b64(pub), signature: b64(sign(null, msg, signer)) };
    const out = await sealValue({ ...input, key: signed, version: 3 });
    const file = {
      comment: "Sealed by packages/seal (WebAssembly); opened natively by ls-envelope's sealed_write test.",
      sk_r: priv.toString("hex"),
      org_id: v.org_id,
      secret_id: SECRET.replace(/-/g, ""),
      version: 3,
      value: input.value,
      ciphertext: Buffer.from(out.ciphertext, "base64").toString("hex"),
      wrapped_dek: Buffer.from(out.wrapped_dek, "base64").toString("hex"),
    };
    writeFileSync(
      new URL("../../../crates/ls-envelope/vectors/browser-sealed-v1.json", import.meta.url),
      JSON.stringify(file, null, 2) + "\n",
    );
  });
});

describe("share links", () => {
  const ORG = "0192f0a0-0000-7000-8000-0000000000a1";
  const SHARE = "0192f0a0-0000-7000-8000-0000000000b2";

  it("seals a pasted value that only the link key opens", async () => {
    const link = await newShareLink();
    expect(link.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(link.publicKey, "base64").length).toBe(32);
    expect(link.lookup).not.toContain(link.key);
    expect(await shareLookup(link.key)).toBe(link.lookup);
    const sealed = await sealShare({ value: "canary-share-91", link, orgId: ORG, shareId: SHARE });
    expect(JSON.stringify(sealed)).not.toContain("canary-share-91");
    const m = { org_id: ORG, bind_id: SHARE, version: 1, ...sealed };
    expect(await openShare(link.key, m)).toBe("canary-share-91");
    const other = await newShareLink();
    await expect(openShare(other.key, m)).rejects.toThrow(/does not open/);
    await expect(openShare(link.key, { ...m, version: 2 })).rejects.toThrow(/does not open/);
  });
});

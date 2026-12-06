#!/usr/bin/env python3
"""Independent generator for the hybrid seal-key signature vectors (seal-key-sig-v2.json).

The message is written out by hand (length-prefixed fields, big-endian u16) and signed twice
with pyca/cryptography, not the Rust code under test: Ed25519 (RFC 8032) and ML-DSA-65
(FIPS 204, empty context). The verifying key is `ed25519 vk (32) || ML-DSA-65 vk (1952)` and the
signature `ed25519 sig (64) || ML-DSA-65 sig (3309)`; a verifier must accept both halves. The
public keys signed are X-Wing keys derived the way `gen_xwing_hpke_vectors.py` derives them.
Needs pyca/cryptography 46 or later (checked with 50.0.1). Re-run only when the format changes:

    python3 crates/ls-envelope/vectors/gen_seal_key_sig_vectors.py > crates/ls-envelope/vectors/seal-key-sig-v2.json

`xwing_sk` is the X-Wing seed behind `public_key`, so a test can open what it sealed to it. All
keys and ids are fixed test data, not secrets.
"""
import hashlib
import json
import struct

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.asymmetric.mldsa import MLDSA65PrivateKey
from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PrivateKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

DOMAIN = b"locksmith.seal-key.v2"


def field(b):
    return struct.pack(">H", len(b)) + b


def xwing_public_key(sk):
    expanded = hashlib.shake_256(sk).digest(96)
    pk_m = MLKEM768PrivateKey.from_seed_bytes(expanded[:64]).public_key().public_bytes_raw()
    pk_x = X25519PrivateKey.from_private_bytes(expanded[64:96]).public_key().public_bytes(
        Encoding.Raw, PublicFormat.Raw)
    return pk_m + pk_x


def vec(name, ed_seed, ml_seed, org, env, key_id, xwing_sk):
    ed = Ed25519PrivateKey.from_private_bytes(ed_seed)
    ml = MLDSA65PrivateKey.from_seed_bytes(ml_seed)
    pk = xwing_public_key(xwing_sk)
    msg = field(DOMAIN) + field(org) + field(env) + field(key_id) + field(pk)
    vk = ed.public_key().public_bytes_raw() + ml.public_key().public_bytes_raw()
    sig = ed.sign(msg) + ml.sign(msg)
    assert len(vk) == 32 + 1952 and len(sig) == 64 + 3309
    return {
        "name": name,
        "ed25519_seed": ed_seed.hex(),
        "ml_dsa_seed": ml_seed.hex(),
        "vk_g": vk.hex(),
        "org_id": org.hex(),
        "environment_id": env.hex(),
        "key_id": key_id.hex(),
        "xwing_sk": xwing_sk.hex(),
        "public_key": pk.hex(),
        "message": msg.hex(),
        "signature": sig.hex(),
    }


def b(n, start):
    return bytes((start + i) % 256 for i in range(n))


vectors = [
    vec("sequential", b(32, 0), b(32, 0x60), b(16, 0x10), b(16, 0x20), b(16, 0x30), b(32, 0x40)),
    vec("other-environment", b(32, 0), b(32, 0x60), b(16, 0x10), b(16, 0x21), b(16, 0x30),
        b(32, 0x40)),
    vec("other-key", b(32, 0x80), b(32, 0xE0), b(16, 0xA0), b(16, 0xB0), b(16, 0xC0),
        b(32, 0xD0)),
]
print(json.dumps({"domain": DOMAIN.decode(), "vectors": vectors}, indent=2))

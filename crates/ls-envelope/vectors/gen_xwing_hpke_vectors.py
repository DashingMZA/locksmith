#!/usr/bin/env python3
"""Independent generator for the X-Wing HPKE-wrapped DEK vectors (hpke-xwing-v1.json, alg_id 4).

Writes out X-Wing (draft-connolly-cfrg-xwing-kem: SHAKE256 key expansion, ML-KEM-768 and X25519,
SHA3-256 combiner) and RFC 9180 base mode with KEM id 0x647a (draft-ietf-hpke-pq), HKDF-SHA256 and
AES-256-GCM over pyca/cryptography primitives (ML-KEM-768, X25519, HMAC-SHA256, AESGCM) and
hashlib, not the Rust `hpke` / `x-wing` crates under test. pyca's ML-KEM encapsulation is
randomized, so these are open vectors: the Rust test opens each `wrapped` through the production
path and gets `dek` back.

The X-Wing functions are checked first against the draft's own test vectors: pass the path of
`test-vectors.json` (shipped in the `x-wing` crate, `tests/test-vectors.json`) as the only
argument and the script refuses to write anything unless every vector's pk and shared secret
match. Needs pyca/cryptography 46 or later (checked with 50.0.1). Re-run only when the format
changes:

    python3 crates/ls-envelope/vectors/gen_xwing_hpke_vectors.py \\
        ~/.cargo/registry/src/*/x-wing-0.1.1/tests/test-vectors.json \\
        > crates/ls-envelope/vectors/hpke-xwing-v1.json

All keys, ids and DEKs here are fixed test data, not secrets.
"""
import hashlib
import hmac
import json
import os
import struct
import sys

from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PrivateKey, MLKEM768PublicKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

KEM_ID, KDF_ID, AEAD_ID = 0x647A, 0x0001, 0x0002
HPKE_SUITE = b"HPKE" + struct.pack(">HHH", KEM_ID, KDF_ID, AEAD_ID)
NK, NN = 32, 12
XWING_LABEL = bytes.fromhex("5c2e2f2f5e5c")  # \./ /^\

AAD_LABEL = b"locksmith-ct"
ALG_XWING = 4


# --- X-Wing ---------------------------------------------------------------------------------

def x25519_pub(priv):
    return priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


def expand_decapsulation_key(sk):
    expanded = hashlib.shake_256(sk).digest(96)
    sk_m = MLKEM768PrivateKey.from_seed_bytes(expanded[:64])  # d || z
    pk_m = sk_m.public_key().public_bytes_raw()
    sk_x = X25519PrivateKey.from_private_bytes(expanded[64:96])
    return sk_m, sk_x, pk_m, x25519_pub(sk_x)


def public_key(sk):
    _, _, pk_m, pk_x = expand_decapsulation_key(sk)
    return pk_m + pk_x


def combiner(ss_m, ss_x, ct_x, pk_x):
    return hashlib.sha3_256(ss_m + ss_x + ct_x + pk_x + XWING_LABEL).digest()


def encapsulate(pk):
    pk_m, pk_x = pk[:1184], pk[1184:]
    ek_x = X25519PrivateKey.generate()
    ct_x = x25519_pub(ek_x)
    ss_x = ek_x.exchange(X25519PublicKey.from_public_bytes(pk_x))
    ss_m, ct_m = MLKEM768PublicKey.from_public_bytes(pk_m).encapsulate()
    return combiner(ss_m, ss_x, ct_x, pk_x), ct_m + ct_x


def decapsulate(ct, sk):
    sk_m, sk_x, _, pk_x = expand_decapsulation_key(sk)
    ct_m, ct_x = ct[:1088], ct[1088:]
    ss_m = sk_m.decapsulate(ct_m)
    ss_x = sk_x.exchange(X25519PublicKey.from_public_bytes(ct_x))
    return combiner(ss_m, ss_x, ct_x, pk_x)


def check_draft_vectors(path):
    with open(path) as f:
        vectors = json.load(f)
    assert len(vectors) >= 3
    for v in vectors:
        sk = bytes.fromhex(v["sk"])
        assert public_key(sk).hex() == v["pk"], "pk mismatch"
        assert decapsulate(bytes.fromhex(v["ct"]), sk).hex() == v["ss"], "ss mismatch"


# --- RFC 9180 key schedule (HKDF-SHA256) ----------------------------------------------------

def extract(salt, ikm):
    return hmac.new(salt or b"\x00" * 32, ikm, hashlib.sha256).digest()


def expand(prk, info, length):
    out, t, i = b"", b"", 1
    while len(out) < length:
        t = hmac.new(prk, t + info + bytes([i]), hashlib.sha256).digest()
        out += t
        i += 1
    return out[:length]


def labeled_extract(suite, salt, label, ikm):
    return extract(salt, b"HPKE-v1" + suite + label + ikm)


def labeled_expand(suite, prk, label, info, length):
    return expand(prk, struct.pack(">H", length) + b"HPKE-v1" + suite + label + info, length)


def key_schedule_base(shared, info):
    psk_id_hash = labeled_extract(HPKE_SUITE, b"", b"psk_id_hash", b"")
    info_hash = labeled_extract(HPKE_SUITE, b"", b"info_hash", info)
    ctx = b"\x00" + psk_id_hash + info_hash
    secret = labeled_extract(HPKE_SUITE, shared, b"secret", b"")
    key = labeled_expand(HPKE_SUITE, secret, b"key", ctx, NK)
    nonce = labeled_expand(HPKE_SUITE, secret, b"base_nonce", ctx, NN)
    return key, nonce


# --- Locksmith A0-7 framing -----------------------------------------------------------------

def field(b):
    return struct.pack(">H", len(b)) + b


def info_bytes(org_id, secret_id, version):
    return field(org_id) + field(secret_id) + field(struct.pack(">I", version)) + field(b"dek-wrap")


def header(key_id):
    return b"LS" + bytes([1, ALG_XWING]) + key_id


def aad(hdr, org_id, secret_id, version):
    return (field(AAD_LABEL) + field(hdr) + field(org_id) + field(secret_id)
            + field(struct.pack(">I", version)) + field(b"dek-wrap"))


CASES = [
    dict(name="basic", sk_r=b"\x01" * 32, key_id=b"\x33" * 16,
         org_id=b"\x01" * 16, secret_id=b"\x02" * 16, version=7, dek=bytes(range(32))),
    dict(name="version-0", sk_r=bytes(range(32)), key_id=bytes(range(16)),
         org_id=bytes(range(16, 32)), secret_id=bytes(range(32, 48)), version=0,
         dek=b"\x42" * 32),
    dict(name="max-version", sk_r=bytes(range(255, 223, -1)), key_id=b"\xff" * 16,
         org_id=b"\xaa" * 16, secret_id=b"\xbb" * 16, version=0xFFFFFFFF,
         dek=bytes(range(0x30, 0x50))),
]


def main():
    if len(sys.argv) != 2 or not os.path.exists(sys.argv[1]):
        sys.exit("usage: gen_xwing_hpke_vectors.py <x-wing test-vectors.json>")
    check_draft_vectors(sys.argv[1])
    out = []
    for c in CASES:
        pk_r = public_key(c["sk_r"])
        shared, enc = encapsulate(pk_r)
        assert decapsulate(enc, c["sk_r"]) == shared
        info = info_bytes(c["org_id"], c["secret_id"], c["version"])
        key, nonce = key_schedule_base(shared, info)
        hdr = header(c["key_id"])
        a = aad(hdr, c["org_id"], c["secret_id"], c["version"])
        ct_tag = AESGCM(key).encrypt(nonce, c["dek"], a)  # sequence 0: nonce = base_nonce
        wrapped = hdr + enc + ct_tag
        assert len(wrapped) == 1188
        out.append({
            "name": c["name"],
            "sk_r": c["sk_r"].hex(),
            "pk_r": pk_r.hex(),
            "key_id": c["key_id"].hex(),
            "org_id": c["org_id"].hex(),
            "secret_id": c["secret_id"].hex(),
            "version": c["version"],
            "dek": c["dek"].hex(),
            "wrapped": wrapped.hex(),
        })

    print(json.dumps({
        "format": "ls-envelope HPKE-wrapped DEK (A0-7 header, alg_id 4; RFC 9180 base mode, "
                  "KEM X-Wing 0x647a, HKDF-SHA256, AES-256-GCM)",
        "generator": "vectors/gen_xwing_hpke_vectors.py (X-Wing and RFC 9180 over pyca/cryptography)",
        "vectors": out,
    }, indent=2))


if __name__ == "__main__":
    main()

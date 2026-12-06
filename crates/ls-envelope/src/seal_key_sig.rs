//! The seal signer's signature over an environment seal key (t7 design decision 2).
//!
//! The core signs `(org, environment, key_id, public key)` when it provisions an environment's
//! seal key. Every client pins the signer's verifying key and calls [`verify_seal_key`] before
//! sealing, so a control plane that serves its own key cannot get a value sealed to it. This
//! crate only verifies; signing lives in the core, and the control plane never holds the
//! signing key.
//!
//! The signature is hybrid, so it stays unforgeable if either algorithm falls (for Ed25519, to a
//! quantum computer): Ed25519 (RFC 8032) and ML-DSA-65 (FIPS 204, empty context) over the same
//! message, and a verifier accepts only when both hold.
//!
//! ```text
//! verifying key = ed25519_vk(32) | ml_dsa_65_vk(1952)
//! signature     = ed25519_sig(64) | ml_dsa_65_sig(3309)
//! ```
//!
//! Signed message, each field a big-endian `u16` length then its bytes (the
//! [`ls_crypto::aead::Aad`] encoding, so field boundaries cannot shift):
//!
//! ```text
//! "locksmith.seal-key.v2" | org_id(16) | environment_id(16) | key_id(16) | public_key(1216)
//! ```
//!
//! The domain tag keeps the signature from being valid for any other signed message. `v1`
//! (Ed25519 alone over X25519 keys) is retired: those keys are replaced on next use, and no
//! client seals to them.

use crate::{EnvelopeError, KeyId, SealKeyKind, SealPublicKey};
use ed25519_dalek::{Signature, VerifyingKey};
use ls_crypto::aead::Aad;
use ml_dsa::{EncodedVerifyingKey, MlDsa65, Verifier as _};

/// Domain separation tag, the first field of the signed message.
pub const SEAL_KEY_SIG_DOMAIN: &[u8] = b"locksmith.seal-key.v2";
/// Length of an Ed25519 verifying key.
pub const ED25519_VERIFYING_KEY_LEN: usize = 32;
/// Length of an ML-DSA-65 verifying key.
pub const ML_DSA_65_VERIFYING_KEY_LEN: usize = 1952;
/// Length of an Ed25519 signature.
pub const ED25519_SIG_LEN: usize = 64;
/// Length of an ML-DSA-65 signature.
pub const ML_DSA_65_SIG_LEN: usize = 3309;
/// Length of the hybrid verifying key: Ed25519 then ML-DSA-65.
pub const GATEWAY_VERIFYING_KEY_LEN: usize =
    ED25519_VERIFYING_KEY_LEN + ML_DSA_65_VERIFYING_KEY_LEN;
/// Length of the hybrid signature: Ed25519 then ML-DSA-65.
pub const SEAL_KEY_SIG_LEN: usize = ED25519_SIG_LEN + ML_DSA_65_SIG_LEN;

/// The exact bytes the signer signs for an environment seal key.
pub fn seal_key_message(
    org_id: &[u8; 16],
    environment_id: &[u8; 16],
    key_id: &KeyId,
    public_key: &SealPublicKey,
) -> Vec<u8> {
    Aad::new()
        .field(SEAL_KEY_SIG_DOMAIN)
        .field(org_id)
        .field(environment_id)
        .field(&key_id.0)
        .field(&public_key.to_bytes())
        .as_bytes()
        .to_vec()
}

/// Check the hybrid `signature` over the seal key against the pinned verifying key: both the
/// Ed25519 and the ML-DSA-65 half must verify, and the key must be an X-Wing key. Any failure
/// (a key or signature of the wrong length, a malformed half, an X25519 key, or a signature over
/// a different org, environment, key id or public key) is [`EnvelopeError::Integrity`]; the
/// caller must then seal and send nothing.
pub fn verify_seal_key(
    verifying_key: &[u8],
    org_id: &[u8; 16],
    environment_id: &[u8; 16],
    key_id: &KeyId,
    public_key: &SealPublicKey,
    signature: &[u8],
) -> Result<(), EnvelopeError> {
    if verifying_key.len() != GATEWAY_VERIFYING_KEY_LEN
        || signature.len() != SEAL_KEY_SIG_LEN
        || public_key.kind() != SealKeyKind::XWing
    {
        return Err(EnvelopeError::Integrity);
    }
    let (ed_vk, ml_vk) = verifying_key.split_at(ED25519_VERIFYING_KEY_LEN);
    let (ed_sig, ml_sig) = signature.split_at(ED25519_SIG_LEN);
    let msg = seal_key_message(org_id, environment_id, key_id, public_key);

    let ed_vk: &[u8; ED25519_VERIFYING_KEY_LEN] =
        ed_vk.try_into().map_err(|_| EnvelopeError::Integrity)?;
    let ed_sig: &[u8; ED25519_SIG_LEN] = ed_sig.try_into().map_err(|_| EnvelopeError::Integrity)?;
    let ed_vk = VerifyingKey::from_bytes(ed_vk).map_err(|_| EnvelopeError::Integrity)?;
    let ed_ok = ed_vk
        .verify_strict(&msg, &Signature::from_bytes(ed_sig))
        .is_ok();

    let ml_vk =
        EncodedVerifyingKey::<MlDsa65>::try_from(ml_vk).map_err(|_| EnvelopeError::Integrity)?;
    let ml_vk = ml_dsa::VerifyingKey::<MlDsa65>::decode(&ml_vk);
    let ml_sig =
        ml_dsa::Signature::<MlDsa65>::try_from(ml_sig).map_err(|_| EnvelopeError::Integrity)?;
    let ml_ok = ml_vk.verify(&msg, &ml_sig).is_ok();

    if ed_ok && ml_ok {
        Ok(())
    } else {
        Err(EnvelopeError::Integrity)
    }
}

/// HKDF-SHA256 info that turns the signer's 32-byte seed into its ML-DSA-65 seed. The Ed25519
/// key is the seed itself, so a deployment keeps one secret (`seal-signing-key`) and existing
/// seeds keep their Ed25519 half.
pub const ML_DSA_SEED_INFO: &str = "locksmith.seal-sign.ml-dsa-65.v1";

/// The seal signer: Ed25519 and ML-DSA-65 keys derived from one 32-byte seed. Signs with both
/// ([`SealKeySigner::sign`]); [`verify_seal_key`] checks both. Held only by the core.
///
/// No `Debug`, `Display` or `Clone`; both keys are zeroized on drop.
#[cfg(feature = "sign")]
pub struct SealKeySigner {
    ed: ed25519_dalek::SigningKey,
    ml: ml_dsa::SigningKey<MlDsa65>,
}

#[cfg(feature = "sign")]
impl SealKeySigner {
    /// From the 32-byte seed. `seed` is zeroized when it drops here.
    pub fn from_seed(seed: ls_crypto::SecretKey32) -> Self {
        let ed = ed25519_dalek::SigningKey::from_bytes(seed.expose());
        let ml_seed = ls_crypto::kdf::hkdf(seed.expose(), ML_DSA_SEED_INFO);
        let ml = ml_dsa::SigningKey::<MlDsa65>::from_seed(&(*ml_seed.expose()).into());
        Self { ed, ml }
    }

    /// The hybrid verifying key, `ed25519_vk(32) | ml_dsa_65_vk(1952)`, pinned into clients.
    pub fn verifying_key(&self) -> Vec<u8> {
        let mut vk = Vec::with_capacity(GATEWAY_VERIFYING_KEY_LEN);
        vk.extend_from_slice(&self.ed.verifying_key().to_bytes());
        vk.extend_from_slice(&self.ml.expanded_key().verifying_key().encode());
        vk
    }

    /// The hybrid signature over `msg`, `ed25519_sig(64) | ml_dsa_65_sig(3309)`. ML-DSA signs
    /// deterministically (FIPS 204 with an empty context), as Ed25519 does.
    pub fn sign(&self, msg: &[u8]) -> Vec<u8> {
        use ed25519_dalek::Signer as _;
        let ml = self
            .ml
            .expanded_key()
            .sign_deterministic(msg, &[])
            .expect("an empty context is within ML-DSA's 255-byte limit");
        let mut sig = Vec::with_capacity(SEAL_KEY_SIG_LEN);
        sig.extend_from_slice(&self.ed.sign(msg).to_bytes());
        sig.extend_from_slice(&ml.encode());
        sig
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    struct File {
        vectors: Vec<Vector>,
    }

    #[derive(serde::Deserialize)]
    struct Vector {
        name: String,
        /// The signer's hybrid verifying key (`vk_g` in the file).
        vk_g: String,
        org_id: String,
        environment_id: String,
        key_id: String,
        public_key: String,
        message: String,
        signature: String,
    }

    fn arr<const N: usize>(h: &str) -> [u8; N] {
        hex::decode(h).unwrap().try_into().unwrap()
    }

    /// Generated independently by `vectors/gen_seal_key_sig_vectors.py` (hand-written message,
    /// pyca/cryptography Ed25519 and ML-DSA-65), not by the code under test.
    fn vectors() -> Vec<Vector> {
        let f: File =
            serde_json::from_str(include_str!("../vectors/seal-key-sig-v2.json")).unwrap();
        assert!(f.vectors.len() >= 3, "vector file lost entries");
        f.vectors
    }

    impl Vector {
        fn parts(&self) -> ([u8; 16], [u8; 16], KeyId, SealPublicKey) {
            (
                arr(&self.org_id),
                arr(&self.environment_id),
                KeyId(arr(&self.key_id)),
                SealPublicKey::from_bytes(&hex::decode(&self.public_key).unwrap()).unwrap(),
            )
        }
    }

    #[test]
    fn seal_key_sig_message_matches_vectors() {
        for v in vectors() {
            let (o, e, k, p) = v.parts();
            assert_eq!(
                hex::encode(seal_key_message(&o, &e, &k, &p)),
                v.message,
                "{}",
                v.name
            );
        }
    }

    #[test]
    fn seal_key_sig_vectors_verify() {
        for v in vectors() {
            let (o, e, k, p) = v.parts();
            verify_seal_key(
                &hex::decode(&v.vk_g).unwrap(),
                &o,
                &e,
                &k,
                &p,
                &hex::decode(&v.signature).unwrap(),
            )
            .unwrap_or_else(|_| panic!("{} did not verify", v.name));
        }
    }

    #[test]
    fn seal_key_sig_refuses_substituted_inputs() {
        let v = &vectors()[0];
        let (o, e, k, p) = v.parts();
        let vk = hex::decode(&v.vk_g).unwrap();
        let sig = hex::decode(&v.signature).unwrap();
        // A substituted public key (the control plane's own).
        let other_pk = crate::SealPrivateKey::generate().unwrap().public_key();
        assert_eq!(
            verify_seal_key(&vk, &o, &e, &k, &other_pk, &sig),
            Err(EnvelopeError::Integrity)
        );
        // Another org, environment or key id.
        let mut o2 = o;
        o2[0] ^= 1;
        assert!(verify_seal_key(&vk, &o2, &e, &k, &p, &sig).is_err());
        let mut e2 = e;
        e2[0] ^= 1;
        assert!(verify_seal_key(&vk, &o, &e2, &k, &p, &sig).is_err());
        assert!(verify_seal_key(&vk, &o, &e, &KeyId([9u8; 16]), &p, &sig).is_err());
        // A different (unpinned) verifying key, and wrong lengths.
        let other_vk = hex::decode(&vectors()[2].vk_g).unwrap();
        assert!(verify_seal_key(&other_vk, &o, &e, &k, &p, &sig).is_err());
        assert!(verify_seal_key(&vk[..32], &o, &e, &k, &p, &sig).is_err());
        assert!(verify_seal_key(&vk, &o, &e, &k, &p, &sig[..64]).is_err());
        // An X25519 key is never accepted, whatever the signature.
        let x25519 = SealPublicKey::from_bytes(&[7u8; 32]).unwrap();
        assert!(verify_seal_key(&vk, &o, &e, &k, &x25519, &sig).is_err());
    }

    /// Each half is required: a flipped bit in either one alone fails, and so does a
    /// signature whose other half comes from another signer.
    #[test]
    fn seal_key_sig_needs_both_halves() {
        let v = &vectors()[0];
        let (o, e, k, p) = v.parts();
        let vk = hex::decode(&v.vk_g).unwrap();
        let sig = hex::decode(&v.signature).unwrap();
        for i in [10, ED25519_SIG_LEN + 10, SEAL_KEY_SIG_LEN - 1] {
            let mut bad = sig.clone();
            bad[i] ^= 1;
            assert_eq!(
                verify_seal_key(&vk, &o, &e, &k, &p, &bad),
                Err(EnvelopeError::Integrity),
                "bit {i}"
            );
        }
        // The Ed25519 half of vector 0 with the ML-DSA key of vector 2 (and so on): never both.
        let other = &vectors()[2];
        let other_vk = hex::decode(&other.vk_g).unwrap();
        let mut mixed_vk = vk[..ED25519_VERIFYING_KEY_LEN].to_vec();
        mixed_vk.extend_from_slice(&other_vk[ED25519_VERIFYING_KEY_LEN..]);
        assert!(verify_seal_key(&mixed_vk, &o, &e, &k, &p, &sig).is_err());
        let mut mixed_vk = other_vk[..ED25519_VERIFYING_KEY_LEN].to_vec();
        mixed_vk.extend_from_slice(&vk[ED25519_VERIFYING_KEY_LEN..]);
        assert!(verify_seal_key(&mixed_vk, &o, &e, &k, &p, &sig).is_err());
    }

    /// The signer's output verifies, and its ML-DSA half matches pyca/cryptography's key from
    /// the same seed (vector "sequential": Ed25519 seed `00..1f`, ML-DSA seed given directly).
    #[cfg(feature = "sign")]
    #[test]
    fn signer_round_trip_and_ml_dsa_key_matches_pyca() {
        let signer = SealKeySigner::from_seed(ls_crypto::SecretKey32::from_bytes([3; 32]));
        let vk = signer.verifying_key();
        assert_eq!(vk.len(), GATEWAY_VERIFYING_KEY_LEN);
        let sk = crate::SealPrivateKey::generate().unwrap();
        let (o, e, k) = ([1; 16], [2; 16], KeyId([4; 16]));
        let msg = seal_key_message(&o, &e, &k, &sk.public_key());
        let sig = signer.sign(&msg);
        assert_eq!(sig.len(), SEAL_KEY_SIG_LEN);
        verify_seal_key(&vk, &o, &e, &k, &sk.public_key(), &sig).unwrap();
        // Deterministic, like Ed25519.
        assert_eq!(sig, signer.sign(&msg));

        #[derive(serde::Deserialize)]
        struct Seeds {
            ml_dsa_seed: String,
            vk_g: String,
        }
        #[derive(serde::Deserialize)]
        struct F {
            vectors: Vec<Seeds>,
        }
        let f: F = serde_json::from_str(include_str!("../vectors/seal-key-sig-v2.json")).unwrap();
        let seed: [u8; 32] = hex::decode(&f.vectors[0].ml_dsa_seed)
            .unwrap()
            .try_into()
            .unwrap();
        let ml = ml_dsa::SigningKey::<MlDsa65>::from_seed(&seed.into());
        assert_eq!(
            hex::encode(ml.expanded_key().verifying_key().encode()),
            f.vectors[0].vk_g[2 * ED25519_VERIFYING_KEY_LEN..]
        );
    }
}

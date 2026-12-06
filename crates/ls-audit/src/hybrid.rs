//! Post-quantum checkpoint signatures: Ed25519 and ML-DSA-65 (FIPS 204) together.
//!
//! A checkpoint signed only with Ed25519 could be forged by whoever later has a quantum
//! computer and the public key, which undoes the ledger's tamper evidence for the past. A hybrid
//! checkpoint carries both signatures over the same [`crate::CheckpointBody::message`], and a
//! verifier trusts it only when both verify, so it holds while either algorithm does:
//!
//! ```text
//! signature     = ed25519_sig(64) | ml_dsa_65_sig(3309)      (3373 bytes)
//! verifying key = ed25519_vk(32)  | ml_dsa_65_vk(1952)       (1984 bytes)
//! key id        = <ed25519 key id>+ml-dsa-65:<first 8 bytes of SHA-256(ml_dsa_65_vk), hex>
//! ```
//!
//! The Ed25519 half still comes from the KMS (OpenBao transit `audit-checkpoint`); the ML-DSA half
//! is signed here from a 32-byte seed (FIPS 204 key generation seed), because the KMS has no
//! ML-DSA keys yet. ML-DSA signs deterministically with an empty context, as Ed25519 does.
//!
//! Every checkpoint covers the whole chain up to its head, so once one hybrid checkpoint exists,
//! older Ed25519-only checkpoints protect nothing it does not.

use ml_dsa::{EncodedVerifyingKey, MlDsa65, Verifier as _};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub const ED25519_SIGNATURE_LEN: usize = 64;
pub const ML_DSA_SIGNATURE_LEN: usize = 3309;
pub const HYBRID_SIGNATURE_LEN: usize = ED25519_SIGNATURE_LEN + ML_DSA_SIGNATURE_LEN;
pub const ED25519_PUBLIC_KEY_LEN: usize = 32;
pub const ML_DSA_PUBLIC_KEY_LEN: usize = 1952;
pub const HYBRID_PUBLIC_KEY_LEN: usize = ED25519_PUBLIC_KEY_LEN + ML_DSA_PUBLIC_KEY_LEN;

/// The id of an ML-DSA-65 verifying key: `ml-dsa-65:<first 8 bytes of its SHA-256, hex>`.
pub fn ml_dsa_key_id(verifying_key: &[u8]) -> String {
    format!(
        "ml-dsa-65:{}",
        hex::encode(&Sha256::digest(verifying_key)[..8])
    )
}

/// The id of a hybrid key: the Ed25519 key's id, `+`, [`ml_dsa_key_id`].
pub fn hybrid_key_id(ed25519_key_id: &str, ml_dsa_verifying_key: &[u8]) -> String {
    format!("{ed25519_key_id}+{}", ml_dsa_key_id(ml_dsa_verifying_key))
}

/// An ML-DSA-65 verifying key, decoded once.
#[derive(Debug, Clone)]
pub struct MlDsaVerifyingKey(Box<ml_dsa::VerifyingKey<MlDsa65>>);

impl MlDsaVerifyingKey {
    /// From its 1952-byte encoding; `None` for any other length.
    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        let enc = EncodedVerifyingKey::<MlDsa65>::try_from(bytes).ok()?;
        Some(Self(Box::new(ml_dsa::VerifyingKey::<MlDsa65>::decode(
            &enc,
        ))))
    }

    /// Whether `signature` (3309 bytes) is this key's FIPS 204 signature over `message` with an
    /// empty context.
    pub fn verify(&self, message: &[u8], signature: &[u8]) -> bool {
        ml_dsa::Signature::<MlDsa65>::try_from(signature)
            .map(|s| self.0.verify(message, &s).is_ok())
            .unwrap_or(false)
    }
}

/// The ML-DSA-65 half of the checkpoint signing key. No `Debug`, `Display` or `Clone`; the key is
/// zeroized on drop.
pub struct MlDsaCheckpointKey {
    key: ml_dsa::SigningKey<MlDsa65>,
    verifying_key: Vec<u8>,
}

impl MlDsaCheckpointKey {
    /// From the 32-byte FIPS 204 key generation seed (zeroized when it drops here).
    pub fn from_seed(seed: Zeroizing<[u8; 32]>) -> Self {
        let key = ml_dsa::SigningKey::<MlDsa65>::from_seed(&(*seed).into());
        let verifying_key = key.expanded_key().verifying_key().encode().to_vec();
        Self { key, verifying_key }
    }

    /// The 1952-byte verifying key.
    pub fn verifying_key(&self) -> &[u8] {
        &self.verifying_key
    }

    /// [`ml_dsa_key_id`] of this key.
    pub fn key_id(&self) -> String {
        ml_dsa_key_id(&self.verifying_key)
    }

    /// The 3309-byte signature over `message`.
    pub fn sign(&self, message: &[u8]) -> Vec<u8> {
        self.key
            .expanded_key()
            .sign_deterministic(message, &[])
            .expect("an empty context is within ML-DSA's 255-byte limit")
            .encode()
            .to_vec()
    }

    /// The hybrid key id and signature from an Ed25519 signature the KMS made over `message`.
    pub fn combine(
        &self,
        ed25519_key_id: &str,
        ed25519_signature: &[u8],
        message: &[u8],
    ) -> (String, Vec<u8>) {
        let mut signature = Vec::with_capacity(HYBRID_SIGNATURE_LEN);
        signature.extend_from_slice(ed25519_signature);
        signature.extend_from_slice(&self.sign(message));
        (
            hybrid_key_id(ed25519_key_id, &self.verifying_key),
            signature,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_and_verifies_and_names_the_key() {
        let k = MlDsaCheckpointKey::from_seed(Zeroizing::new([9; 32]));
        assert_eq!(k.verifying_key().len(), ML_DSA_PUBLIC_KEY_LEN);
        let vk = MlDsaVerifyingKey::from_bytes(k.verifying_key()).unwrap();
        let sig = k.sign(b"m");
        assert_eq!(sig.len(), ML_DSA_SIGNATURE_LEN);
        assert!(vk.verify(b"m", &sig));
        assert!(!vk.verify(b"n", &sig));
        assert!(!vk.verify(b"m", &sig[1..]));
        // Deterministic, and the id follows the key.
        assert_eq!(k.sign(b"m"), sig);
        assert!(k.key_id().starts_with("ml-dsa-65:") && k.key_id().len() == 10 + 16);
        let other = MlDsaCheckpointKey::from_seed(Zeroizing::new([8; 32]));
        assert_ne!(other.key_id(), k.key_id());
        let (id, hybrid) = k.combine("audit-checkpoint:1", &[1; 64], b"m");
        assert_eq!(id, format!("audit-checkpoint:1+{}", k.key_id()));
        assert_eq!(hybrid.len(), HYBRID_SIGNATURE_LEN);
        assert!(MlDsaVerifyingKey::from_bytes(&[0; 32]).is_none());
    }

    /// The ML-DSA-65 public key `just up` pins for the dev seed (bytes 0x40..0x5f,
    /// `LOCKSMITH_AUDIT_CHECKPOINT_ML_DSA_SEED` in infra/compose/.env.example), made with pyca
    /// `cryptography` (an independent FIPS 204 implementation).
    #[test]
    fn the_dev_seed_matches_the_pinned_public_key() {
        let seed: [u8; 32] = std::array::from_fn(|i| 0x40 + i as u8);
        let k = MlDsaCheckpointKey::from_seed(Zeroizing::new(seed));
        let pinned = include_str!("../../../infra/compose/dev-checkpoint-ml-dsa-key.b64");
        let pinned = base64_decode(pinned.trim());
        assert_eq!(k.verifying_key(), pinned.as_slice());
    }

    /// Standard base64 with padding (test only; the crate has no base64 dependency).
    fn base64_decode(s: &str) -> Vec<u8> {
        const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = Vec::new();
        let (mut acc, mut bits) = (0u32, 0);
        for c in s.bytes().filter(|c| *c != b'=') {
            acc = (acc << 6) | A.iter().position(|a| *a == c).unwrap() as u32;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((acc >> bits) as u8);
            }
        }
        out
    }
}

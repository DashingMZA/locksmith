//! Composite ML-DSA-44 + Ed25519 signatures (`ML-DSA-44-Ed25519`), as the IETF JOSE draft
//! draft-ietf-jose-pq-composite-sigs defines them for JWS, on top of the composite ML-DSA of
//! draft-ietf-lamps-pq-composite-sigs (`id-MLDSA44-Ed25519-SHA512`):
//!
//! ```text
//! M'         = Prefix || Label || len(ctx) || ctx || SHA-512(M)
//! signature  = ML-DSA-44.Sign(sk, M', ctx = Label)(2420) || Ed25519.Sign(sk, M')(64)
//! public key = ML-DSA-44 public key(1312) || Ed25519 public key(32)
//! ```
//!
//! A signature is valid only when both halves verify, so it holds while either algorithm does.
//! JWS uses an empty `ctx`. RustCrypto `ml-dsa` is not audited; it is only ever used together with
//! Ed25519 here. Checked against the LAMPS working group's test vector
//! (`vectors/composite-mldsa44-ed25519.json`).

use ed25519_dalek::{Signature as EdSignature, Signer as _, SigningKey as EdSigningKey};
use ml_dsa::{EncodedVerifyingKey, MlDsa44};
use sha2::{Digest, Sha512};
use zeroize::Zeroizing;

/// The JOSE `alg` (and COSE algorithm name).
pub const ALG: &str = "ML-DSA-44-Ed25519";
/// `CompositeAlgorithmSignatures2025`.
pub const PREFIX: &[u8] = b"CompositeAlgorithmSignatures2025";
/// The algorithm's label (also the ML-DSA context).
pub const LABEL: &[u8] = b"COMPSIG-MLDSA44-Ed25519-SHA512";
pub const ML_DSA_PUBLIC_KEY_LEN: usize = 1312;
pub const ML_DSA_SIGNATURE_LEN: usize = 2420;
pub const PUBLIC_KEY_LEN: usize = ML_DSA_PUBLIC_KEY_LEN + 32;
pub const SIGNATURE_LEN: usize = ML_DSA_SIGNATURE_LEN + 64;

/// The message representative `M'`. `None` when `ctx` is longer than 255 bytes.
fn representative(message: &[u8], ctx: &[u8]) -> Option<Vec<u8>> {
    let len = u8::try_from(ctx.len()).ok()?;
    let mut m = Vec::with_capacity(PREFIX.len() + LABEL.len() + 1 + ctx.len() + 64);
    m.extend_from_slice(PREFIX);
    m.extend_from_slice(LABEL);
    m.push(len);
    m.extend_from_slice(ctx);
    m.extend_from_slice(&Sha512::digest(message));
    Some(m)
}

/// The composite private key. No `Debug`, `Display` or `Clone`; both halves zeroize on drop.
pub struct SigningKey {
    ml: ml_dsa::SigningKey<MlDsa44>,
    ed: EdSigningKey,
    public: Vec<u8>,
}

impl SigningKey {
    /// From the ML-DSA-44 key generation seed and the Ed25519 private key (seed), the draft's
    /// private key `mldsaSeed || tradSK`. Both are zeroized when they drop here.
    pub fn from_seeds(ml_dsa_seed: Zeroizing<[u8; 32]>, ed25519_seed: Zeroizing<[u8; 32]>) -> Self {
        let ml = ml_dsa::SigningKey::<MlDsa44>::from_seed(&(*ml_dsa_seed).into());
        let ed = EdSigningKey::from_bytes(&ed25519_seed);
        let mut public = Vec::with_capacity(PUBLIC_KEY_LEN);
        public.extend_from_slice(&ml.expanded_key().verifying_key().encode());
        public.extend_from_slice(&ed.verifying_key().to_bytes());
        Self { ml, ed, public }
    }

    /// The composite public key (1344 bytes).
    pub fn public_key(&self) -> &[u8] {
        &self.public
    }

    /// The composite signature over `message` with an empty context (2484 bytes). ML-DSA signs
    /// deterministically, as Ed25519 does.
    pub fn sign(&self, message: &[u8]) -> Vec<u8> {
        let m = representative(message, &[]).expect("an empty context fits");
        let ml = self
            .ml
            .expanded_key()
            .sign_deterministic(&m, LABEL)
            .expect("the label is within ML-DSA's 255-byte context limit");
        let mut sig = Vec::with_capacity(SIGNATURE_LEN);
        sig.extend_from_slice(&ml.encode());
        sig.extend_from_slice(&self.ed.sign(&m).to_bytes());
        sig
    }
}

/// The composite public key, decoded once.
#[derive(Debug, Clone)]
pub struct VerifyingKey {
    ml: Box<ml_dsa::VerifyingKey<MlDsa44>>,
    ed: ed25519_dalek::VerifyingKey,
}

impl VerifyingKey {
    /// From the 1344-byte composite public key; `None` for any other length or an invalid
    /// Ed25519 point.
    pub fn from_bytes(public: &[u8]) -> Option<Self> {
        if public.len() != PUBLIC_KEY_LEN {
            return None;
        }
        let (ml, ed) = public.split_at(ML_DSA_PUBLIC_KEY_LEN);
        let ml = EncodedVerifyingKey::<MlDsa44>::try_from(ml).ok()?;
        let ed = ed25519_dalek::VerifyingKey::from_bytes(&<[u8; 32]>::try_from(ed).ok()?).ok()?;
        Some(Self {
            ml: Box::new(ml_dsa::VerifyingKey::<MlDsa44>::decode(&ml)),
            ed,
        })
    }

    /// Whether `signature` is a valid composite signature over `message` with `ctx`. Both halves
    /// are always checked.
    pub fn verify_with_context(&self, message: &[u8], ctx: &[u8], signature: &[u8]) -> bool {
        let Some(m) = representative(message, ctx) else {
            return false;
        };
        if signature.len() != SIGNATURE_LEN {
            return false;
        }
        let (ml, ed) = signature.split_at(ML_DSA_SIGNATURE_LEN);
        let ml_ok = ml_dsa::Signature::<MlDsa44>::try_from(ml)
            .map(|s| self.ml.verify_with_context(&m, LABEL, &s))
            .unwrap_or(false);
        let ed_ok = <[u8; 64]>::try_from(ed)
            .map(|s| {
                self.ed
                    .verify_strict(&m, &EdSignature::from_bytes(&s))
                    .is_ok()
            })
            .unwrap_or(false);
        ml_ok && ed_ok
    }

    /// [`Self::verify_with_context`] with an empty context, as JWS uses.
    pub fn verify(&self, message: &[u8], signature: &[u8]) -> bool {
        self.verify_with_context(message, &[], signature)
    }
}

#[cfg(test)]
mod tests {
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD as B64;

    use super::*;

    fn vector() -> serde_json::Value {
        serde_json::from_str(include_str!("../vectors/composite-mldsa44-ed25519.json")).unwrap()
    }

    fn b64(v: &serde_json::Value) -> Vec<u8> {
        B64.decode(v.as_str().unwrap()).unwrap()
    }

    /// The LAMPS test vector: its key pair derives here, and its signatures (with and without a
    /// context) verify under our verifier.
    #[test]
    fn lamps_test_vector() {
        let v = vector();
        let (pk, sk, m, ctx) = (b64(&v["pk"]), b64(&v["sk"]), b64(&v["m"]), b64(&v["ctx"]));
        let seed = |b: &[u8]| Zeroizing::new(<[u8; 32]>::try_from(b).unwrap());
        let ours = SigningKey::from_seeds(seed(&sk[..32]), seed(&sk[32..]));
        assert_eq!(ours.public_key(), pk.as_slice());

        let vk = VerifyingKey::from_bytes(&pk).unwrap();
        assert!(vk.verify(&m, &b64(&v["s"])));
        assert!(vk.verify_with_context(&m, &ctx, &b64(&v["sWithContext"])));
        assert!(!vk.verify(&m, &b64(&v["sWithContext"])), "context is bound");
        // Ours verifies too, and the vector's signature does not verify another message.
        assert!(vk.verify(&m, &ours.sign(&m)));
        assert!(!vk.verify(b"other", &b64(&v["s"])));
    }

    #[test]
    fn both_halves_are_required() {
        let k = SigningKey::from_seeds(Zeroizing::new([1; 32]), Zeroizing::new([2; 32]));
        let vk = VerifyingKey::from_bytes(k.public_key()).unwrap();
        let sig = k.sign(b"m");
        assert_eq!(sig.len(), SIGNATURE_LEN);
        assert!(vk.verify(b"m", &sig));
        for i in [
            0,
            ML_DSA_SIGNATURE_LEN - 1,
            ML_DSA_SIGNATURE_LEN,
            SIGNATURE_LEN - 1,
        ] {
            let mut bad = sig.clone();
            bad[i] ^= 1;
            assert!(!vk.verify(b"m", &bad), "byte {i}");
        }
        assert!(!vk.verify(b"m", &sig[..ML_DSA_SIGNATURE_LEN]));
        // Another Ed25519 half under the same ML-DSA half.
        let other = SigningKey::from_seeds(Zeroizing::new([1; 32]), Zeroizing::new([3; 32]));
        let mut mixed = sig[..ML_DSA_SIGNATURE_LEN].to_vec();
        mixed.extend_from_slice(&other.sign(b"m")[ML_DSA_SIGNATURE_LEN..]);
        assert!(!vk.verify(b"m", &mixed));
        assert!(VerifyingKey::from_bytes(&k.public_key()[1..]).is_none());
    }
}

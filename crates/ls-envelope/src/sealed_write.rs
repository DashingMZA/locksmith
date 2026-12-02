//! One call that seals a secret value for an environment (t7 design decisions 1 to 3), shared by
//! the browser (`crates/ls-seal-wasm`) and native clients.
//!
//! 1. Check the gateway's signature over the environment seal key against the pinned verifying
//!    key ([`verify_seal_key`]). On any failure nothing is sealed.
//! 2. Seal the value under a fresh DEK ([`seal_version`], purpose `secret-payload`).
//! 3. Seal the DEK to the environment's public key with HPKE ([`seal_dek_hpke`], purpose
//!    `dek-wrap`).
//!
//! The version number is part of both bindings, so the caller must seal for the version the
//! server will accept (`next_version` from the seal-key response). The result holds no plaintext
//! and no key: only the two blobs the API stores.

use crate::header::{Binding, KeyId, Purpose};
use crate::{
    EnvelopeError, GATEWAY_VERIFYING_KEY_LEN, SEAL_KEY_SIG_LEN, SealPublicKey, SecretBytes,
    seal_dek_hpke, seal_version, verify_seal_key,
};

/// The environment seal key as the API serves it, with the gateway's signature.
pub struct SealKey {
    pub key_id: KeyId,
    pub public_key: [u8; 32],
    pub signature: [u8; SEAL_KEY_SIG_LEN],
}

/// Where the value goes: the binding of the version being written.
pub struct SealTarget {
    pub org_id: [u8; 16],
    pub environment_id: [u8; 16],
    pub secret_id: [u8; 16],
    pub version: u32,
}

/// What a sealed write sends: the payload ciphertext and the HPKE-wrapped DEK. Neither is secret.
pub struct SealedWrite {
    pub ciphertext: Vec<u8>,
    pub wrapped_dek: Vec<u8>,
}

/// Verify the seal key, then seal `value` for `target`. The DEK is zeroized before this returns.
pub fn seal_for_environment(
    gateway_verifying_key: &[u8; GATEWAY_VERIFYING_KEY_LEN],
    key: &SealKey,
    target: &SealTarget,
    value: &SecretBytes,
) -> Result<SealedWrite, EnvelopeError> {
    let public_key = SealPublicKey::from_bytes(key.public_key);
    verify_seal_key(
        gateway_verifying_key,
        &target.org_id,
        &target.environment_id,
        &key.key_id,
        &public_key,
        &key.signature,
    )?;
    let payload = Binding {
        org_id: target.org_id,
        secret_id: target.secret_id,
        version: target.version,
        purpose: Purpose::SecretPayload,
    };
    let sealed = seal_version(&payload, value)?;
    let wrap = Binding {
        purpose: Purpose::DekWrap,
        ..payload
    };
    let wrapped_dek = seal_dek_hpke(sealed.dek(), &public_key, key.key_id, &wrap)?;
    let (ciphertext, dek) = sealed.into_parts();
    drop(dek);
    Ok(SealedWrite {
        ciphertext,
        wrapped_dek,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{DataKey, Header, SealPrivateKey, open_dek_hpke, open_version, seal_key_message};
    use ed25519_dalek::{Signer, SigningKey};

    fn setup() -> (SigningKey, SealPrivateKey, SealKey, SealTarget) {
        let signer = SigningKey::from_bytes(&[7; 32]);
        let sk = SealPrivateKey::generate().unwrap();
        let target = SealTarget {
            org_id: [1; 16],
            environment_id: [2; 16],
            secret_id: [3; 16],
            version: 4,
        };
        let key_id = KeyId([9; 16]);
        let msg = seal_key_message(
            &target.org_id,
            &target.environment_id,
            &key_id,
            &sk.public_key(),
        );
        let key = SealKey {
            key_id,
            public_key: sk.public_key().to_bytes(),
            signature: signer.sign(&msg).to_bytes(),
        };
        (signer, sk, key, target)
    }

    #[test]
    fn sealed_write_opens_with_the_environment_private_key() {
        let (signer, sk, key, t) = setup();
        let w = seal_for_environment(
            &signer.verifying_key().to_bytes(),
            &key,
            &t,
            &SecretBytes::new(b"canary-value".to_vec()),
        )
        .unwrap();
        assert!(!w.ciphertext.windows(12).any(|x| x == b"canary-value"));
        let b = Binding {
            org_id: t.org_id,
            secret_id: t.secret_id,
            version: t.version,
            purpose: Purpose::DekWrap,
        };
        let dek = open_dek_hpke(&sk, &b, &w.wrapped_dek).unwrap();
        let dek = DataKey::from_parts(Header::parse(&w.ciphertext).unwrap().key_id, dek);
        let pb = Binding {
            purpose: Purpose::SecretPayload,
            ..b
        };
        assert!(open_version(&dek, &pb, &w.ciphertext).unwrap().expose() == b"canary-value");
    }

    #[test]
    fn a_key_not_signed_by_the_pinned_gateway_seals_nothing() {
        let (_, _, key, t) = setup();
        let other = SigningKey::from_bytes(&[8; 32]).verifying_key().to_bytes();
        let r = seal_for_environment(&other, &key, &t, &SecretBytes::new(b"v".to_vec()));
        assert!(matches!(r, Err(EnvelopeError::Integrity)));
        // A key signed for another environment is refused too.
        let (signer, _, key, mut t) = setup();
        t.environment_id = [5; 16];
        let r = seal_for_environment(
            &signer.verifying_key().to_bytes(),
            &key,
            &t,
            &SecretBytes::new(b"v".to_vec()),
        );
        assert!(matches!(r, Err(EnvelopeError::Integrity)));
    }

    /// Cross-language: a value sealed by the WebAssembly build (`packages/seal`, vector written by
    /// its test with `GEN_SEAL_VECTOR=1`) opens here with the environment's private key.
    #[test]
    fn browser_sealed_vector_opens_natively() {
        #[derive(serde::Deserialize)]
        struct V {
            sk_r: String,
            org_id: String,
            secret_id: String,
            version: u32,
            value: String,
            ciphertext: String,
            wrapped_dek: String,
        }
        let v: V = serde_json::from_str(include_str!("../vectors/browser-sealed-v1.json")).unwrap();
        let arr = |h: &str| -> [u8; 16] { hex::decode(h).unwrap().try_into().unwrap() };
        let sk = SealPrivateKey::from_secret(crate::SecretKey32::from_bytes(
            hex::decode(&v.sk_r).unwrap().try_into().unwrap(),
        ));
        let b = Binding {
            org_id: arr(&v.org_id),
            secret_id: arr(&v.secret_id),
            version: v.version,
            purpose: Purpose::DekWrap,
        };
        let ct = hex::decode(&v.ciphertext).unwrap();
        let dek = open_dek_hpke(&sk, &b, &hex::decode(&v.wrapped_dek).unwrap()).unwrap();
        let dek = DataKey::from_parts(Header::parse(&ct).unwrap().key_id, dek);
        let pb = Binding {
            purpose: Purpose::SecretPayload,
            ..b
        };
        assert!(open_version(&dek, &pb, &ct).unwrap().expose() == v.value.as_bytes());
        // Bound to its version: the same blobs do not open as another version.
        let other = Binding {
            version: v.version + 1,
            ..b
        };
        assert!(open_dek_hpke(&sk, &other, &hex::decode(&v.wrapped_dek).unwrap()).is_err());
    }
}

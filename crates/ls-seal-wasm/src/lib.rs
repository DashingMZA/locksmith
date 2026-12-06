//! The browser's only sealing code: `ls-envelope` compiled to WebAssembly (t7 design decision 4).
//!
//! [`seal`] verifies the environment seal key's hybrid (Ed25519 and ML-DSA-65) signature against the pinned verifying
//! key, seals the value under a fresh data key and seals that key to the environment's X-Wing key with HPKE (hybrid
//! post-quantum), then returns the two blobs the API stores.
//! The value is copied once into `SecretBytes` (zeroized on drop when this returns). The JavaScript string it came
//! from cannot be zeroized; the console reads it from the input, passes it here and clears the input.
//!
//! Nothing here logs, and errors are fixed strings that never carry the value or key bytes.

use ls_envelope::{KeyId, SealKey, SealTarget, SecretBytes, seal_for_environment};
use wasm_bindgen::prelude::*;

/// The sealed write: `ciphertext` and `wrapped_dek`, both safe to send.
#[wasm_bindgen]
pub struct Sealed {
    ciphertext: Vec<u8>,
    wrapped_dek: Vec<u8>,
}

#[wasm_bindgen]
impl Sealed {
    #[wasm_bindgen(getter)]
    pub fn ciphertext(&self) -> Vec<u8> {
        self.ciphertext.clone()
    }
    #[wasm_bindgen(getter, js_name = wrappedDek)]
    pub fn wrapped_dek(&self) -> Vec<u8> {
        self.wrapped_dek.clone()
    }
}

fn arr<const N: usize>(b: &[u8], what: &str) -> Result<[u8; N], JsError> {
    b.try_into()
        .map_err(|_| JsError::new(&format!("{what} must be {N} bytes")))
}

/// Seal `value` for one secret version. Ids are the 16 raw bytes of each UUID. Refuses (and seals nothing) when
/// the seal key is not an X-Wing key or its signature does not verify under `verifying_key`.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn seal(
    value: &str,
    verifying_key: &[u8],
    org_id: &[u8],
    environment_id: &[u8],
    secret_id: &[u8],
    version: u32,
    key_id: &[u8],
    public_key: &[u8],
    signature: &[u8],
) -> Result<Sealed, JsError> {
    if value.is_empty() {
        return Err(JsError::new("the value is empty"));
    }
    let key = SealKey {
        key_id: KeyId(arr(key_id, "key_id")?),
        public_key: public_key.to_vec(),
        signature: signature.to_vec(),
    };
    let target = SealTarget {
        org_id: arr(org_id, "org_id")?,
        environment_id: arr(environment_id, "environment_id")?,
        secret_id: arr(secret_id, "secret_id")?,
        version,
    };
    let value = SecretBytes::new(value.as_bytes().to_vec());
    let w = seal_for_environment(verifying_key, &key, &target, &value).map_err(|e| match e {
        ls_envelope::EnvelopeError::Integrity => {
            JsError::new("the environment key is not signed by this workspace's gateway")
        }
        _ => JsError::new("sealing failed"),
    })?;
    drop(value);
    Ok(Sealed {
        ciphertext: w.ciphertext,
        wrapped_dek: w.wrapped_dek,
    })
}

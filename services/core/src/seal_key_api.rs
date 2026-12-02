//! Environment seal keys (t7 design decisions 2 and 5).
//!
//! `POST /v1/seal-keys/provision` makes a fresh X25519 key pair for one environment inside the core, wraps the
//! private half with the KMS and signs `(org, environment, key id, public key)` with the core's seal-signing key.
//! It answers with the public key, the wrapped private key and the signature; the private key itself never leaves
//! this process and is zeroized before the response is sent. The caller (the API) stores the answer; it never holds
//! the private half and cannot produce a valid signature for a key of its own.
//!
//! `GET /v1/seal-keys/verifying-key` returns the public verifying key, which the deploy pins into every client
//! build (the console, the CLI) so a client checks the signature before it seals.
//!
//! The private key is wrapped like a data key, with the binding `(org, environment, version 0, dek-wrap)`. Secret
//! versions start at 1, so no data key of any secret shares that binding.

use std::sync::Arc;

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use ed25519_dalek::{Signer as _, SigningKey};
use http::{HeaderValue, StatusCode, header};
use ls_crypto::SecretKey32;
use ls_envelope::{Binding, DataKey, KeyId, Purpose, SealPrivateKey, seal_key_message};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::app::AppState;
use crate::audit_api::problem;

/// The seal-signing seed is not 32 bytes of standard base64. Carries nothing of the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidSealSeed;

impl std::fmt::Display for InvalidSealSeed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the seal signing key must be 32 bytes of base64")
    }
}

impl std::error::Error for InvalidSealSeed {}

/// The core's Ed25519 seal-signing key. No `Debug`, `Display` or `Clone`; zeroized on drop (ed25519-dalek).
pub struct SealSigner {
    key: SigningKey,
    id: String,
}

impl SealSigner {
    /// From a base64 32-byte seed (`LOCKSMITH_CORE_SEAL_SIGNING_KEY`).
    pub fn from_base64_seed(seed: &str) -> Result<Self, InvalidSealSeed> {
        let raw = Zeroizing::new(
            B64.decode(seed.trim().as_bytes())
                .map_err(|_| InvalidSealSeed)?,
        );
        let seed: Zeroizing<[u8; 32]> =
            Zeroizing::new(raw.as_slice().try_into().map_err(|_| InvalidSealSeed)?);
        let key = SigningKey::from_bytes(&seed);
        let vk = key.verifying_key().to_bytes();
        // A short public id, so a rotated key is told apart: the first 8 bytes of the verifying key.
        let id = format!("seal-sign:{}", hex(&vk[..8]));
        Ok(Self { key, id })
    }

    pub fn verifying_key(&self) -> [u8; 32] {
        self.key.verifying_key().to_bytes()
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    fn sign(&self, msg: &[u8]) -> [u8; 64] {
        self.key.sign(msg).to_bytes()
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProvisionRequest {
    org_id: Uuid,
    environment_id: Uuid,
}

#[derive(Serialize)]
struct ProvisionResponse {
    key_id: Uuid,
    public_key: String,
    wrapped_private_key: String,
    wrap_key_id: String,
    signature: String,
    signing_key_id: String,
}

#[derive(Serialize)]
struct VerifyingKeyResponse {
    signing_key_id: String,
    verifying_key: String,
}

fn no_store<T: Serialize>(body: T) -> Response {
    (
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(body),
    )
        .into_response()
}

fn signer(state: &AppState) -> Option<&Arc<SealSigner>> {
    state.seal_signer()
}

fn no_signer() -> Response {
    problem(
        StatusCode::SERVICE_UNAVAILABLE,
        "seal signing key not configured",
    )
}

pub async fn provision(State(state): State<AppState>, body: Bytes) -> Response {
    let Ok(req) = serde_json::from_slice::<ProvisionRequest>(&body) else {
        return problem(StatusCode::BAD_REQUEST, "malformed request");
    };
    let Some(signer) = signer(&state) else {
        return no_signer();
    };
    let Some(kms) = state.dek_kms() else {
        return problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "key management not configured",
        );
    };
    let Ok(private) = SecretKey32::random() else {
        return problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "key generation unavailable",
        );
    };
    let key_id = Uuid::new_v4();
    let public =
        SealPrivateKey::from_secret(SecretKey32::from_bytes(*private.expose())).public_key();
    let binding = Binding {
        org_id: *req.org_id.as_bytes(),
        secret_id: *req.environment_id.as_bytes(),
        version: 0,
        purpose: Purpose::DekWrap,
    };
    let held = DataKey::from_parts(KeyId(*key_id.as_bytes()), private);
    let wrapped = kms.wrap(&held, &binding).await;
    drop(held);
    let wrapped = match wrapped {
        Ok(w) => w,
        Err(e) => {
            tracing::warn!(error = %e, "KMS refused to wrap a seal key");
            return problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "key management unavailable",
            );
        }
    };
    let msg = seal_key_message(
        req.org_id.as_bytes(),
        req.environment_id.as_bytes(),
        &KeyId(*key_id.as_bytes()),
        &public,
    );
    no_store(ProvisionResponse {
        key_id,
        public_key: B64.encode(public.to_bytes()),
        wrapped_private_key: B64.encode(wrapped.as_bytes()),
        wrap_key_id: wrapped.key_id().to_string(),
        signature: B64.encode(signer.sign(&msg)),
        signing_key_id: signer.id().to_owned(),
    })
}

pub async fn verifying_key(State(state): State<AppState>) -> Response {
    match signer(&state) {
        Some(s) => no_store(VerifyingKeyResponse {
            signing_key_id: s.id().to_owned(),
            verifying_key: B64.encode(s.verifying_key()),
        }),
        None => no_signer(),
    }
}

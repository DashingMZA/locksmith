//! `POST /v1/invite-tokens/mint` and `/hash` (T6 design decision 9): org invite tokens.
//!
//! An invite link is a bearer credential, so the NestJS API never generates one (as B1-5 rules
//! for enrollment secrets). A token is 32 random bytes as base64url text (43 characters, no
//! padding); the caller stores only `token_hash`, the SHA-256 of that text in hex, and finds an
//! invite again by hashing what was presented. The token carries 256 random bits, so a plain
//! SHA-256 is enough (no password-hashing work is needed). The core stores nothing, never logs a
//! token and answers `no-store`.

use axum::Json;
use axum::body::Bytes;
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use http::{HeaderValue, StatusCode, header};
use secrecy::{ExposeSecret, SecretString};
use serde::{Serialize, Serializer};
use sha2::{Digest, Sha256};

use crate::audit_api::{hex, problem};
use crate::enrollment_api::EnrollmentInput;

/// Length of a token's text: base64url of 32 bytes without padding.
const TOKEN_CHARS: usize = 43;

/// A freshly minted invite token, returned once. No `Debug`, `Display` or `Clone`.
struct InviteToken(SecretString);

impl Serialize for InviteToken {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.0.expose_secret())
    }
}

/// No `Debug`: it carries the token.
#[derive(Serialize)]
struct Minted {
    token: InviteToken,
    token_hash: String,
}

/// No `Debug`: it carries the presented token.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct HashRequest {
    token: EnrollmentInput,
}

#[derive(Serialize)]
struct Hashed {
    token_hash: String,
}

fn hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

fn well_formed(token: &str) -> bool {
    token.len() == TOKEN_CHARS
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn no_store(body: impl Serialize) -> Response {
    (
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(body),
    )
        .into_response()
}

/// A new token and the hash to store. Takes an empty JSON object.
pub async fn mint(body: Bytes) -> Response {
    let empty =
        matches!(serde_json::from_slice(&body), Ok(serde_json::Value::Object(m)) if m.is_empty());
    if !empty {
        return problem(StatusCode::BAD_REQUEST, "malformed request");
    }
    let Ok(random) = ls_crypto::SecretKey32::random() else {
        return problem(StatusCode::SERVICE_UNAVAILABLE, "random source unavailable");
    };
    let token = SecretString::from(URL_SAFE_NO_PAD.encode(random.expose()));
    let token_hash = hash(token.expose_secret());
    no_store(Minted {
        token: InviteToken(token),
        token_hash,
    })
}

/// The hash of a presented token. Anything that is not shaped like a token is a 400 with static
/// text; the token is never echoed.
pub async fn hash_token(body: Bytes) -> Response {
    let Ok(req) = serde_json::from_slice::<HashRequest>(&body) else {
        return problem(StatusCode::BAD_REQUEST, "malformed request");
    };
    if !well_formed(req.token.expose()) {
        return problem(StatusCode::BAD_REQUEST, "malformed token");
    }
    no_store(Hashed {
        token_hash: hash(req.token.expose()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_the_hex_sha256_of_the_token_text() {
        // SHA-256("abc"), FIPS 180-2 appendix B.1.
        assert_eq!(
            hash("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn only_43_base64url_characters_are_a_token() {
        assert!(well_formed(&"A".repeat(43)));
        assert!(well_formed(&format!("{}-_", "a9".repeat(20) + "Z")));
        for bad in [
            "",
            &"A".repeat(42),
            &"A".repeat(44),
            &format!("{}=", "A".repeat(42)),
            &format!("{}+", "A".repeat(42)),
        ] {
            assert!(!well_formed(bad), "{bad}");
        }
    }
}

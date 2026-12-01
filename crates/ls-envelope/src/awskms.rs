//! [`KeyWrapper`] over AWS KMS (the cloud key store), with the `dek-wrap` header's alg_id
//! [`header::ALG_AWS_KMS`].
//!
//! Two calls of the KMS JSON API, `TrentService.Encrypt` and `TrentService.Decrypt`, signed with
//! SigV4 here (ring HMAC and SHA-256) instead of the AWS SDK, which would add a large dependency
//! tree and its own credential and retry machinery for two requests.
//!
//! The wrapped DEK stores the opaque KMS ciphertext blob behind a `dek-wrap` header whose key id is
//! the configured [`WrapKeyId`]. The A0-7 AAD (header and binding) is bound through the KMS
//! encryption context as its hex SHA-256 (`locksmith-aad`), so KMS refuses to unwrap under another
//! row, version or key, and CloudTrail records a digest instead of row identifiers. Decrypt pins
//! `KeyId` to the configured key, so a blob made under another key is refused by KMS too.
//!
//! The default endpoint is the dual-stack `https://kms.{region}.api.aws`, reachable over IPv6
//! without a NAT gateway.
//!
//! Secret handling: the secret access key and session token live in [`AwsCredentials`] (zeroized,
//! no Debug/Display/Clone). The DEK's base64 form, the request body and the decrypt response are
//! built in zeroizing buffers; copies inside hyper and rustls are outside this crate's control.

use crate::DataKey;
use crate::header::{self, Binding};
use crate::wrap::{self, KeyWrapper, TransportKind, WrapError, WrapKeyId, WrappedDek};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use ls_crypto::SecretKey32;
use reqwest::header::{CONTENT_TYPE, HeaderValue};
use ring::{digest, hmac};
use std::fmt::Write as _;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

const MAX_RESPONSE: usize = 64 * 1024;
const JSON_1_1: &str = "application/x-amz-json-1.1";
/// The encryption-context key that carries the A0-7 AAD digest.
pub const AAD_CONTEXT_KEY: &str = "locksmith-aad";

/// AWS credentials (an access key, its secret and an optional session token). Zeroized on drop;
/// no `Debug`, `Display`, `Clone` or serde.
pub struct AwsCredentials {
    access_key_id: String,
    secret_access_key: Zeroizing<String>,
    session_token: Option<Zeroizing<String>>,
}

impl AwsCredentials {
    pub fn new(
        access_key_id: String,
        secret_access_key: String,
        session_token: Option<String>,
    ) -> Result<Self, WrapError> {
        let secret_access_key = Zeroizing::new(secret_access_key);
        let session_token = session_token.filter(|t| !t.is_empty()).map(Zeroizing::new);
        let printable = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_graphic());
        if !printable(&access_key_id)
            || !printable(&secret_access_key)
            || session_token.as_ref().is_some_and(|t| !printable(t))
        {
            return Err(WrapError::InvalidConfig);
        }
        Ok(Self {
            access_key_id,
            secret_access_key,
            session_token,
        })
    }

    /// `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`: what Lambda gives a
    /// function for its execution role.
    pub fn from_env() -> Result<Self, WrapError> {
        let var = |k: &str| std::env::var(k).ok();
        Self::new(
            var("AWS_ACCESS_KEY_ID").ok_or(WrapError::InvalidConfig)?,
            var("AWS_SECRET_ACCESS_KEY").ok_or(WrapError::InvalidConfig)?,
            var("AWS_SESSION_TOKEN"),
        )
    }
}

/// Wraps DEKs with an AWS KMS symmetric key. `Debug` shows the endpoint, region and keys, never
/// the credentials.
pub struct AwsKms {
    client: reqwest::Client,
    endpoint: String,
    host: String,
    region: String,
    kms_key: String,
    key: WrapKeyId,
    creds: AwsCredentials,
}

impl AwsKms {
    /// `kms_key` is the KMS key's ARN (or id); `key` is the name and version recorded in each
    /// wrapped DEK's header and row. Uses the region's dual-stack endpoint and the same client
    /// defaults as [`crate::OpenBaoTransit::new`].
    pub fn new(
        region: &str,
        kms_key: &str,
        key: WrapKeyId,
        creds: AwsCredentials,
    ) -> Result<Self, WrapError> {
        let client = ls_http::builder()
            .map_err(|_| WrapError::Client)?
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| WrapError::Client)?;
        Self::with_client(
            client,
            &format!("https://kms.{region}.api.aws"),
            region,
            kms_key,
            key,
            creds,
        )
    }

    /// As [`Self::new`] with a caller-built client and endpoint (tests, Floci, a FIPS endpoint).
    pub fn with_client(
        client: reqwest::Client,
        endpoint: &str,
        region: &str,
        kms_key: &str,
        key: WrapKeyId,
        creds: AwsCredentials,
    ) -> Result<Self, WrapError> {
        let url = reqwest::Url::parse(endpoint).map_err(|_| WrapError::InvalidConfig)?;
        let ok = matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none();
        let host = match (ok, url.host_str()) {
            (true, Some(h)) => match url.port() {
                Some(p) => format!("{h}:{p}"),
                None => h.to_owned(),
            },
            _ => return Err(WrapError::InvalidConfig),
        };
        let region_ok = !region.is_empty()
            && region
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        let kms_key_ok = !kms_key.is_empty()
            && kms_key.len() <= 2048
            && kms_key.bytes().all(|b| b.is_ascii_graphic());
        if !region_ok || !kms_key_ok {
            return Err(WrapError::InvalidConfig);
        }
        Ok(Self {
            client,
            endpoint: url.to_string(),
            host,
            region: region.to_owned(),
            kms_key: kms_key.to_owned(),
            key,
            creds,
        })
    }

    pub fn key(&self) -> &WrapKeyId {
        &self.key
    }

    /// POST one KMS action; return the response body in a zeroizing buffer.
    async fn call(
        &self,
        target: &str,
        body: Zeroizing<Vec<u8>>,
    ) -> Result<Zeroizing<Vec<u8>>, WrapError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| WrapError::Client)?
            .as_secs();
        let signed = sign(&SignInput {
            host: &self.host,
            region: &self.region,
            target,
            body: &body,
            creds: &self.creds,
            unix_secs: now,
        });
        let mut req = self
            .client
            .post(&self.endpoint)
            .header(CONTENT_TYPE, JSON_1_1)
            .header("x-amz-target", target)
            .header("x-amz-date", signed.amz_date.as_str());
        for (name, value) in signed.sensitive {
            let mut v = HeaderValue::from_str(&value).map_err(|_| WrapError::InvalidConfig)?;
            v.set_sensitive(true);
            req = req.header(name, v);
        }
        let mut resp = req
            .body(bytes::Bytes::from_owner(body))
            .send()
            .await
            .map_err(transport)?;
        let status = resp.status();
        let mut out = Zeroizing::new(Vec::with_capacity(1024));
        while let Some(chunk) = resp.chunk().await.map_err(transport)? {
            if out.len() + chunk.len() > MAX_RESPONSE {
                return Err(WrapError::BadResponse);
            }
            if out.len() + chunk.len() > out.capacity() {
                let mut bigger = Zeroizing::new(Vec::with_capacity((out.len() + chunk.len()) * 2));
                bigger.extend_from_slice(&out);
                out = bigger;
            }
            out.extend_from_slice(&chunk);
        }
        if status.is_success() {
            return Ok(out);
        }
        Err(error_for(status.as_u16(), &out))
    }

    fn context(&self, header: &[u8; header::HEADER_LEN], binding: &Binding) -> String {
        hex(digest::digest(&digest::SHA256, header::aad(header, binding).as_bytes()).as_ref())
    }
}

/// KMS reports most failures as HTTP 400 with a `__type`; access problems become
/// [`WrapError::Denied`], everything else [`WrapError::Rejected`] with the status.
fn error_for(status: u16, body: &[u8]) -> WrapError {
    #[derive(serde::Deserialize)]
    struct Err<'a> {
        #[serde(rename = "__type", borrow)]
        kind: Option<&'a str>,
    }
    let kind = serde_json::from_slice::<Err<'_>>(body)
        .ok()
        .and_then(|e| e.kind)
        .map(|k| k.rsplit('#').next().unwrap_or(k).to_owned())
        .unwrap_or_default();
    let denied = matches!(status, 401 | 403)
        || matches!(
            kind.as_str(),
            "AccessDeniedException"
                | "UnrecognizedClientException"
                | "InvalidSignatureException"
                | "ExpiredTokenException"
                | "IncompleteSignature"
                | "MissingAuthenticationToken"
        );
    if denied {
        WrapError::Denied
    } else {
        WrapError::Rejected { status }
    }
}

impl std::fmt::Debug for AwsKms {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AwsKms")
            .field("endpoint", &self.endpoint)
            .field("region", &self.region)
            .field("kms_key", &self.kms_key)
            .field("key", &format_args!("{}", self.key))
            .field("credentials", &"<redacted>")
            .finish()
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "PascalCase")]
struct EncryptReq<'a> {
    key_id: &'a str,
    plaintext: &'a str,
    encryption_context: Context<'a>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "PascalCase")]
struct DecryptReq<'a> {
    key_id: &'a str,
    ciphertext_blob: &'a str,
    encryption_context: Context<'a>,
}

#[derive(serde::Serialize)]
struct Context<'a> {
    #[serde(rename = "locksmith-aad")]
    aad: &'a str,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "PascalCase")]
struct EncryptResp {
    ciphertext_blob: String,
}

/// Borrows the base64 plaintext from the zeroizing response buffer: no owned copy.
#[derive(serde::Deserialize)]
#[serde(rename_all = "PascalCase")]
struct DecryptResp<'a> {
    #[serde(borrow)]
    plaintext: &'a str,
}

impl KeyWrapper for AwsKms {
    async fn wrap(&self, dek: &DataKey, binding: &Binding) -> Result<WrappedDek, WrapError> {
        wrap::require_dek_wrap(binding)?;
        let header = crate::Header::aws_kms(self.key.to_key_id()).encode();
        let aad = self.context(&header, binding);
        let plaintext = Zeroizing::new(B64.encode(dek.expose()));
        let req = EncryptReq {
            key_id: &self.kms_key,
            plaintext: &plaintext,
            encryption_context: Context { aad: &aad },
        };
        let mut body = Zeroizing::new(Vec::with_capacity(4096));
        serde_json::to_writer(&mut *body, &req).map_err(|_| WrapError::BadResponse)?;
        let resp = self.call("TrentService.Encrypt", body).await?;
        let resp: EncryptResp =
            serde_json::from_slice(&resp).map_err(|_| WrapError::BadResponse)?;
        let blob = B64
            .decode(resp.ciphertext_blob)
            .map_err(|_| WrapError::BadResponse)?;
        WrappedDek::assemble_kms(&self.key, &blob)
    }

    async fn unwrap(
        &self,
        wrapped: &WrappedDek,
        binding: &Binding,
    ) -> Result<SecretKey32, WrapError> {
        wrap::require_dek_wrap(binding)?;
        if !wrapped.is_aws_kms() || wrapped.key_id().name() != self.key.name() {
            return Err(WrapError::KeyMismatch);
        }
        let aad = self.context(&wrapped.header(), binding);
        let blob = B64.encode(wrapped.kms_ciphertext());
        let req = DecryptReq {
            key_id: &self.kms_key,
            ciphertext_blob: &blob,
            encryption_context: Context { aad: &aad },
        };
        let mut body = Zeroizing::new(Vec::with_capacity(4096));
        serde_json::to_writer(&mut *body, &req).map_err(|_| WrapError::BadResponse)?;
        let resp = self.call("TrentService.Decrypt", body).await?;
        let resp: DecryptResp<'_> =
            serde_json::from_slice(&resp).map_err(|_| WrapError::BadResponse)?;
        let mut buf = Zeroizing::new([0u8; 48]);
        let n = B64
            .decode_slice(resp.plaintext, &mut buf[..])
            .map_err(|_| WrapError::BadResponse)?;
        if n != 32 {
            return Err(WrapError::BadResponse);
        }
        let mut key = Zeroizing::new([0u8; 32]);
        key.copy_from_slice(&buf[..32]);
        Ok(SecretKey32::from_bytes(*key))
    }
}

struct SignInput<'a> {
    host: &'a str,
    region: &'a str,
    target: &'a str,
    body: &'a [u8],
    creds: &'a AwsCredentials,
    unix_secs: u64,
}

struct Signed {
    amz_date: String,
    /// `authorization` and, with a session token, `x-amz-security-token`.
    sensitive: Vec<(&'static str, Zeroizing<String>)>,
}

/// SigV4 for one `POST /` KMS JSON call. Signed headers: content-type, host, x-amz-date,
/// x-amz-security-token (when present) and x-amz-target.
fn sign(i: &SignInput<'_>) -> Signed {
    let (date, amz_date) = amz_dates(i.unix_secs);
    let mut headers: Vec<(&str, &str)> = vec![
        ("content-type", JSON_1_1),
        ("host", i.host),
        ("x-amz-date", &amz_date),
        ("x-amz-target", i.target),
    ];
    if let Some(t) = &i.creds.session_token {
        headers.push(("x-amz-security-token", t.as_str()));
    }
    headers.sort_by(|a, b| a.0.cmp(b.0));
    let signed_headers = headers
        .iter()
        .map(|(k, _)| *k)
        .collect::<Vec<_>>()
        .join(";");
    let mut canonical = Zeroizing::new(String::from("POST\n/\n\n"));
    for (k, v) in &headers {
        let _ = writeln!(canonical, "{k}:{}", v.trim());
    }
    let _ = write!(
        canonical,
        "\n{signed_headers}\n{}",
        hex(digest::digest(&digest::SHA256, i.body).as_ref())
    );
    let scope = format!("{date}/{}/kms/aws4_request", i.region);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        hex(digest::digest(&digest::SHA256, canonical.as_bytes()).as_ref())
    );
    let mut seed = Zeroizing::new(String::with_capacity(4 + i.creds.secret_access_key.len()));
    seed.push_str("AWS4");
    seed.push_str(&i.creds.secret_access_key);
    let mut key = hmac::Key::new(hmac::HMAC_SHA256, seed.as_bytes());
    for part in [date.as_str(), i.region, "kms", "aws4_request"] {
        let tag = hmac::sign(&key, part.as_bytes());
        key = hmac::Key::new(hmac::HMAC_SHA256, tag.as_ref());
    }
    let signature = hex(hmac::sign(&key, string_to_sign.as_bytes()).as_ref());
    let mut sensitive = vec![(
        "authorization",
        Zeroizing::new(format!(
            "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
            i.creds.access_key_id
        )),
    )];
    if let Some(t) = &i.creds.session_token {
        sensitive.push(("x-amz-security-token", t.clone()));
    }
    Signed {
        amz_date,
        sensitive,
    }
}

/// `(YYYYMMDD, YYYYMMDDTHHMMSSZ)` for a Unix time (UTC, proleptic Gregorian).
fn amz_dates(unix_secs: u64) -> (String, String) {
    let days = (unix_secs / 86_400) as i64;
    let secs = unix_secs % 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let date = format!("{y:04}{m:02}{d:02}");
    let stamp = format!(
        "{date}T{:02}{:02}{:02}Z",
        secs / 3600,
        secs % 3600 / 60,
        secs % 60
    );
    (date, stamp)
}

fn hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(s, "{b:02x}");
    }
    s
}

fn transport(e: reqwest::Error) -> WrapError {
    WrapError::Transport(if e.is_timeout() {
        TransportKind::Timeout
    } else if e.is_connect() {
        TransportKind::Connect
    } else {
        TransportKind::Other
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_utc_calendar_dates() {
        assert_eq!(amz_dates(0), ("19700101".into(), "19700101T000000Z".into()));
        // 2015-08-30T12:36:00Z, the date of AWS's published SigV4 examples.
        assert_eq!(
            amz_dates(1_440_938_160),
            ("20150830".into(), "20150830T123600Z".into())
        );
        // A leap day.
        assert_eq!(amz_dates(1_709_164_800).0, "20240229");
    }

    #[test]
    fn signature_matches_an_independent_sigv4() {
        // Expected signature computed separately with Python's hmac and hashlib from the same
        // canonical request, built by hand from the AWS SigV4 spec.
        let creds = AwsCredentials::new(
            "AKIDEXAMPLE".into(),
            "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY".into(),
            None,
        )
        .unwrap();
        let s = sign(&SignInput {
            host: "kms.us-east-1.api.aws",
            region: "us-east-1",
            target: "TrentService.Encrypt",
            body: b"{}",
            creds: &creds,
            unix_secs: 1_440_938_160,
        });
        assert_eq!(s.amz_date, "20150830T123600Z");
        let auth = s.sensitive[0].1.as_str();
        assert!(auth.starts_with(
            "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/kms/aws4_request, \
             SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature="
        ));
        assert_eq!(&auth[auth.len() - 64..], EXPECTED_SIG);
    }

    const EXPECTED_SIG: &str = "538d76748f28a1ad025623686d8c493a19c8241c67920064d8e613331d34430c";

    #[test]
    fn kms_errors_map_to_denied_or_rejected() {
        assert_eq!(
            error_for(400, br#"{"__type":"AccessDeniedException","message":"x"}"#),
            WrapError::Denied
        );
        assert_eq!(
            error_for(
                400,
                br#"{"__type":"com.amazonaws.kms#InvalidCiphertextException"}"#
            ),
            WrapError::Rejected { status: 400 }
        );
        assert_eq!(error_for(403, b"not json"), WrapError::Denied);
        assert_eq!(error_for(500, b""), WrapError::Rejected { status: 500 });
    }
}

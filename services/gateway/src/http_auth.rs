//! How a relay binding signs in (owner decisions SB-1, SB-2, SB-5, 2026-12-05): the binding names
//! an auth type and the secrets it combines, and the gateway builds the credential from them.
//! Secrets stay as people saved them: a slot is a whole secret, one part of a secret (the user or
//! the password of `user:password`, or a field of a JSON object), or a typed value that is not
//! secret (a username, a client id).
//!
//! | `auth` | needs | sends |
//! |---|---|---|
//! | `header` (default, every binding before SB) | `header`, `template` | `<header>: <template>` |
//! | `basic` | `username` | `Authorization: Basic base64(username:password)` |
//! | `query` | `param` | `?<param>=<key>` on the URL |
//! | `oauth_client` | `client_id`, `token_url`, optional `scope` | `Authorization: Bearer <token>` from a client-credentials grant |
//!
//! The binding's `secret_id` (with its optional `field`) is always the secret part: the
//! password, the key or the client secret. Every secret a binding names needs the agent's relay
//! grant (SB-2). Values live in `Zeroizing` buffers; nothing here logs or formats a value.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;
use zeroize::Zeroizing;

/// The auth types a relay binding offers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthType {
    /// One header from a template holding `{secret}` (bearer, API key header, custom header).
    #[default]
    Header,
    Basic,
    Query,
    OauthClient,
}

impl AuthType {
    pub fn is_header(&self) -> bool {
        *self == Self::Header
    }
}

/// A non-secret part of a credential: a typed value, or (part of) a secret.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
}

impl Slot {
    /// Exactly one of a value or a secret; a field only with a secret.
    pub fn valid(&self) -> bool {
        match (&self.value, self.secret_id, &self.field) {
            (Some(v), None, None) => {
                !v.is_empty() && v.len() <= 256 && !v.chars().any(char::is_control)
            }
            (None, Some(_), f) => f.as_deref().is_none_or(valid_field),
            _ => false,
        }
    }
}

/// `user` or `pass` (the parts of `user:password`), or a JSON key.
pub fn valid_field(f: &str) -> bool {
    (1..=64).contains(&f.len())
        && f.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

/// A query parameter name.
pub fn valid_param(p: &str) -> bool {
    (1..=64).contains(&p.len())
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

/// An OAuth scope string: printable, at most 512 bytes.
pub fn valid_scope(s: &str) -> bool {
    s.len() <= 512 && !s.chars().any(char::is_control)
}

/// An `https` token URL (or `http` where private hosts are allowed: the local mock), with no
/// credentials or fragment.
pub fn valid_token_url(s: &str, allow_plain: bool) -> bool {
    Url::parse(s).is_ok_and(|u| {
        (u.scheme() == "https" || (allow_plain && u.scheme() == "http"))
            && u.host_str().is_some_and(|h| !h.is_empty())
            && u.username().is_empty()
            && u.password().is_none()
            && u.fragment().is_none()
            && s.len() <= 2048
    })
}

/// One part of a secret's value. `None` when the part is missing: no `:` for `user`/`pass`, not a
/// JSON object, or no string at that key.
pub fn part(value: &[u8], field: Option<&str>) -> Option<Zeroizing<Vec<u8>>> {
    match field {
        None => Some(Zeroizing::new(value.to_vec())),
        Some("user") | Some("pass") if value.contains(&b':') => {
            let at = value.iter().position(|b| *b == b':')?;
            let p = if field == Some("user") {
                &value[..at]
            } else {
                &value[at + 1..]
            };
            (!p.is_empty()).then(|| Zeroizing::new(p.to_vec()))
        }
        Some(key) => {
            let mut parsed: serde_json::Value = serde_json::from_slice(value).ok()?;
            let found = parsed
                .get(key)
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.is_empty())
                .map(|s| Zeroizing::new(s.as_bytes().to_vec()));
            wipe(&mut parsed);
            found
        }
    }
}

/// Zero every string in a parsed secret before it is dropped.
fn wipe(v: &mut serde_json::Value) {
    use zeroize::Zeroize;
    match v {
        serde_json::Value::String(s) => s.zeroize(),
        serde_json::Value::Array(a) => a.iter_mut().for_each(wipe),
        serde_json::Value::Object(o) => o.values_mut().for_each(wipe),
        _ => {}
    }
}

/// `Basic base64(user:pass)`.
pub fn basic(user: &[u8], pass: &[u8]) -> Zeroizing<Vec<u8>> {
    let mut raw = Zeroizing::new(Vec::with_capacity(user.len() + pass.len() + 1));
    raw.extend_from_slice(user);
    raw.push(b':');
    raw.extend_from_slice(pass);
    let mut out = Zeroizing::new(b"Basic ".to_vec());
    out.extend_from_slice(B64.encode(&*raw).as_bytes());
    out
}

/// `url` with `param` set to `key` (any value the caller put there is replaced).
pub fn with_param(url: &Url, param: &str, key: &[u8]) -> Option<Url> {
    let key = std::str::from_utf8(key).ok()?;
    let mut out = url.clone();
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| k != param)
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    {
        let mut q = out.query_pairs_mut();
        q.clear();
        for (k, v) in &kept {
            q.append_pair(k, v);
        }
        q.append_pair(param, key);
    }
    Some(out)
}

/// The cache key of a token: binding, client secret version, token URL, scope and a hash of the
/// client id, so an edit to any of them fetches a new token.
pub fn token_key(
    secret_id: Uuid,
    version: u32,
    token_url: &str,
    scope: &str,
    client_id: &[u8],
) -> String {
    let mut h = Sha256::new();
    h.update(client_id);
    let id: String = h
        .finalize()
        .iter()
        .take(12)
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("{secret_id}/{version}/{token_url}/{scope}/{id}")
}

/// Tokens from client-credentials grants, until shortly before they expire. Per gateway
/// instance; a cold instance fetches again.
#[derive(Default)]
pub struct TokenCache {
    tokens: Mutex<HashMap<String, (Zeroizing<String>, Instant)>>,
}

/// Tokens are reused until this long before their expiry.
const MARGIN: Duration = Duration::from_secs(30);
/// Expiry assumed when the server names none, and the longest a token is kept.
const DEFAULT_TTL: Duration = Duration::from_secs(300);
const MAX_TTL: Duration = Duration::from_secs(3600);

impl TokenCache {
    pub fn get(&self, key: &str) -> Option<Zeroizing<String>> {
        let mut map = self.tokens.lock().ok()?;
        let now = Instant::now();
        map.retain(|_, (_, until)| *until > now);
        map.get(key).map(|(t, _)| t.clone())
    }

    pub fn put(&self, key: String, token: Zeroizing<String>, expires_in: Option<u64>) {
        let ttl = expires_in
            .map(Duration::from_secs)
            .unwrap_or(DEFAULT_TTL)
            .min(MAX_TTL);
        let Some(ttl) = ttl.checked_sub(MARGIN) else {
            return;
        };
        if let Ok(mut map) = self.tokens.lock() {
            map.insert(key, (token, Instant::now() + ttl));
        }
    }
}

/// The token endpoint's answer (RFC 6749 section 5.1). Unknown fields are ignored.
#[derive(Deserialize)]
pub struct TokenAnswer {
    /// Moved into a `Zeroizing` by [`TokenAnswer::into_token`] (zeroize has no serde here).
    access_token: String,
    #[serde(default)]
    pub token_type: Option<String>,
    #[serde(default)]
    pub expires_in: Option<u64>,
}

impl TokenAnswer {
    pub fn into_token(mut self) -> Zeroizing<String> {
        Zeroizing::new(std::mem::take(&mut self.access_token))
    }

    /// A bearer token (or one with no type), printable, of a sane size.
    pub fn usable(&self) -> bool {
        let t = &self.access_token;
        self.token_type
            .as_deref()
            .is_none_or(|k| k.eq_ignore_ascii_case("bearer"))
            && (1..=8192).contains(&t.len())
            && t.bytes().all(|b| b.is_ascii_graphic())
    }
}

impl Drop for TokenAnswer {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.access_token);
    }
}

/// The form body of a client-credentials grant. The client authenticates with HTTP Basic
/// (`client_secret_basic`, RFC 6749 section 2.3.1), which every server must accept.
pub fn token_form(scope: Option<&str>) -> String {
    let mut f = url::form_urlencoded::Serializer::new(String::new());
    f.append_pair("grant_type", "client_credentials");
    if let Some(s) = scope.filter(|s| !s.is_empty()) {
        f.append_pair("scope", s);
    }
    f.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parts_of_a_secret_as_people_save_them() {
        assert_eq!(
            &*part(b"bot@acme:tok-123", Some("user")).unwrap(),
            b"bot@acme"
        );
        assert_eq!(
            &*part(b"bot@acme:tok:123", Some("pass")).unwrap(),
            b"tok:123"
        );
        assert_eq!(&*part(b"whole", None).unwrap(), b"whole");
        assert!(part(b"no-colon", Some("user")).is_none());
        assert!(part(b":only-pass", Some("user")).is_none());
        let json = br#"{"username":"bot","password":"p4ss"}"#;
        assert_eq!(&*part(json, Some("password")).unwrap(), b"p4ss");
        assert!(part(json, Some("missing")).is_none());
        assert!(part(b"not json", Some("password")).is_none());
        // `user` and `pass` are JSON keys when the value is JSON without a colon... it has one,
        // so the split wins; a JSON secret names its own keys.
        assert_eq!(
            &*part(br#"{"user":"x"}"#, Some("user")).unwrap(),
            b"{\"user\""
        );
    }

    #[test]
    fn basic_auth_is_base64_of_user_colon_password() {
        assert_eq!(
            &*basic(b"Aladdin", b"open sesame"),
            b"Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ=="
        );
    }

    #[test]
    fn the_key_parameter_replaces_any_the_caller_sent() {
        let u = Url::parse("https://api.example.com/v1/x?a=1&api_key=mine&b=2").unwrap();
        let out = with_param(&u, "api_key", b"k/+=").unwrap();
        assert_eq!(
            out.as_str(),
            "https://api.example.com/v1/x?a=1&b=2&api_key=k%2F%2B%3D"
        );
        let plain = with_param(&Url::parse("https://h/p").unwrap(), "key", b"v").unwrap();
        assert_eq!(plain.as_str(), "https://h/p?key=v");
    }

    #[test]
    fn slots_are_a_value_or_a_secret() {
        let id = Some(Uuid::nil());
        let s = |value: Option<&str>, secret_id, field: Option<&str>| Slot {
            value: value.map(str::to_owned),
            secret_id,
            field: field.map(str::to_owned),
        };
        assert!(s(Some("bot@acme"), None, None).valid());
        assert!(s(None, id, None).valid());
        assert!(s(None, id, Some("user")).valid());
        assert!(!s(None, None, None).valid());
        assert!(!s(Some("x"), id, None).valid());
        assert!(!s(Some("x"), None, Some("user")).valid());
        assert!(!s(Some(""), None, None).valid());
        assert!(!s(Some("a\nb"), None, None).valid());
        assert!(!s(None, id, Some("a b")).valid());
    }

    #[test]
    fn tokens_are_cached_until_shortly_before_expiry() {
        let c = TokenCache::default();
        c.put("k".into(), Zeroizing::new("t".into()), Some(3600));
        assert_eq!(c.get("k").as_deref().map(String::as_str), Some("t"));
        c.put("short".into(), Zeroizing::new("t".into()), Some(10));
        assert!(
            c.get("short").is_none(),
            "a token expiring within the margin is not kept"
        );
        assert_ne!(
            token_key(Uuid::nil(), 1, "https://t", "", b"a"),
            token_key(Uuid::nil(), 1, "https://t", "", b"b")
        );
    }

    #[test]
    fn token_answers_and_forms() {
        let a: TokenAnswer = serde_json::from_str(
            r#"{"access_token":"abc.def","token_type":"Bearer","expires_in":60,"x":1}"#,
        )
        .unwrap();
        assert!(a.usable());
        let mac: TokenAnswer =
            serde_json::from_str(r#"{"access_token":"abc","token_type":"mac"}"#).unwrap();
        assert!(!mac.usable());
        assert_eq!(
            token_form(Some("read write")),
            "grant_type=client_credentials&scope=read+write"
        );
        assert_eq!(token_form(None), "grant_type=client_credentials");
        assert!(valid_token_url(
            "https://auth.example.com/oauth/token",
            false
        ));
        assert!(!valid_token_url("http://auth.example.com/token", false));
        assert!(valid_token_url("http://auth.test:8080/token", true));
        assert!(!valid_token_url(
            "https://u:p@auth.example.com/token",
            false
        ));
    }
}

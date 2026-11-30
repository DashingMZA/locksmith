//! Org binding. A human request carries a bearer access token, verified against the configured
//! OIDC issuer's JWKS ([`human`], [`jwks`]); the dev-only `X-Locksmith-Dev-Org` header is
//! honoured only when dev auth is enabled and no bearer token is sent. A signed-in person acts in
//! their personal org, or in the org named by [`ORG_HEADER`] when they have a membership in it
//! (T6 design decision 2). Handlers depend only on [`OrgBinding`].
//!
//! The `/internal/v1` routes use [`ServiceOrgBinding`] instead: the caller is the gateway
//! service, authenticated by a static bearer token compared in constant time (S3 design
//! decision 2), which names the org it acts for in [`SERVICE_ORG_HEADER`].

pub mod human;

pub use ls_oidc_verify::{abuse, external, issuers, jwks, jwt};

use axum::extract::FromRequestParts;
use axum::http::header;
use axum::http::request::Parts;
use axum::response::{IntoResponse, Response};
use secrecy::{ExposeSecret, SecretString};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::app::AppState;
use crate::problem::ApiError;
use crate::users;

pub const DEV_ORG_HEADER: &str = "x-locksmith-dev-org";
/// The org an internal (service-token) request acts for.
pub const SERVICE_ORG_HEADER: &str = "x-locksmith-org";

/// The org a signed-in person chooses to act in. Honoured only with a bearer token and only after
/// a membership check; the same header name as [`SERVICE_ORG_HEADER`].
pub const ORG_HEADER: &str = SERVICE_ORG_HEADER;

/// A person's role in an org (T6 design decision 6): data for member management, not a policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OrgRole {
    Owner,
    Admin,
    Member,
}

impl OrgRole {
    fn parse(role: &str) -> Option<Self> {
        match role {
            "owner" => Some(Self::Owner),
            "admin" => Some(Self::Admin),
            "member" => Some(Self::Member),
            _ => None,
        }
    }
}

/// The org a request is bound to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OrgBinding {
    pub org_id: Uuid,
    /// The signed-in person's role in the org, read on this request. `None` with the dev header
    /// (it names no person) and for a person with no membership row in their personal org.
    pub role: Option<OrgRole>,
    /// The signed-in person, when they chose this org with [`ORG_HEADER`]: every tenant
    /// transaction of the request then checks their membership again (see [`crate::db::Scope`]).
    /// `None` for the personal org, which needs no membership, and with the dev header.
    pub member: Option<Uuid>,
}

impl From<OrgBinding> for crate::db::Scope {
    fn from(org: OrgBinding) -> Self {
        Self {
            org_id: org.org_id,
            member: org.member,
        }
    }
}

/// The org named by [`ORG_HEADER`]: `None` when the header is absent, `404` when it is sent more
/// than once or is not a hyphenated UUID (the same answer as an org that does not exist).
fn selected_org(parts: &Parts) -> Result<Option<Uuid>, ApiError> {
    let mut values = parts.headers.get_all(ORG_HEADER).iter();
    let Some(value) = values.next() else {
        return Ok(None);
    };
    value
        .to_str()
        .ok()
        .map(str::trim)
        .filter(|s| s.len() == 36 && values.next().is_none())
        .and_then(|s| Uuid::try_parse(s).ok())
        .map(Some)
        .ok_or_else(ApiError::not_found)
}

/// Rejection for a request with no valid org binding: `401` problem details, no detail about why.
#[derive(Debug)]
pub struct Unauthenticated;

impl IntoResponse for Unauthenticated {
    fn into_response(self) -> Response {
        ApiError::unauthenticated().into_response()
    }
}

impl FromRequestParts<AppState> for OrgBinding {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        // A bearer token is a human credential: it is verified, and a bad one is never
        // downgraded to the dev header. Without human auth configured it is refused too.
        if let Some(value) = parts.headers.get(header::AUTHORIZATION) {
            let (_, user) = human_login(state, value.as_bytes()).await?;
            // The header is only a request: the membership row decides, read on every request so
            // a removed member is refused next time. A miss is `404` and never another org.
            let org_id = selected_org(parts)?.unwrap_or(user.org_id);
            let role = users::role_in(state.db(), user.user_id, org_id)
                .await?
                .as_deref()
                .and_then(OrgRole::parse);
            if role.is_none() && org_id != user.org_id {
                return Err(ApiError::not_found());
            }
            tracing::Span::current().record("org.id", tracing::field::display(org_id));
            // This first check answers early and reads the role; each tenant transaction of
            // the request repeats it, so a removal in between cannot slip through.
            let member = (org_id != user.org_id).then_some(user.user_id);
            return Ok(Self {
                org_id,
                role,
                member,
            });
        }
        if !state.dev_auth() {
            return Err(ApiError::unauthenticated());
        }
        let value = parts
            .headers
            .get(DEV_ORG_HEADER)
            .ok_or_else(ApiError::unauthenticated)?;
        let org_id = value
            .to_str()
            .ok()
            .and_then(|s| Uuid::parse_str(s.trim()).ok())
            .ok_or_else(ApiError::unauthenticated)?;
        tracing::Span::current().record("org.id", tracing::field::display(org_id));
        Ok(Self {
            org_id,
            role: None,
            member: None,
        })
    }
}

/// Verify the bearer token in an `Authorization` value and resolve its user (T1): `401` for any
/// bad token, `403` for an unverified email. A first sign-in creates the user and personal org.
async fn human_login(
    state: &AppState,
    authorization: &[u8],
) -> Result<(human::HumanIdentity, users::ResolvedUser), ApiError> {
    let auth = state.human_auth().ok_or_else(ApiError::unauthenticated)?;
    let token = bearer(authorization)
        .and_then(|t| std::str::from_utf8(t).ok())
        .ok_or_else(ApiError::unauthenticated)?;
    let identity = auth
        .verify(token)
        .await
        .map_err(|_| ApiError::unauthenticated())?;
    let user = users::resolve(state.db(), &identity).await?;
    Ok((identity, user))
}

/// A signed-in human: requires a verified bearer token (the dev header is never accepted) and
/// names the user as well as the org. Used by the sign-in and sign-out routes, whose audit
/// events need the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HumanSession {
    pub user_id: Uuid,
    pub org_id: Uuid,
    /// The issuer that vouched for the identity (public configuration, not a claim to trust
    /// beyond verification).
    pub issuer: String,
}

impl FromRequestParts<AppState> for HumanSession {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let value = parts
            .headers
            .get(header::AUTHORIZATION)
            .ok_or_else(ApiError::unauthenticated)?;
        let (identity, user) = human_login(state, value.as_bytes()).await?;
        tracing::Span::current().record("org.id", tracing::field::display(user.org_id));
        Ok(Self {
            user_id: user.user_id,
            org_id: user.org_id,
            issuer: identity.issuer,
        })
    }
}

/// The gateway service token (S3 design decision 2). No `Debug`, `Display` or `Clone`; the
/// value is only ever compared, in constant time, and never logged or returned.
pub struct ServiceToken(SecretString);

impl ServiceToken {
    pub fn new(token: SecretString) -> Self {
        Self(token)
    }

    /// Constant-time equality with `presented`. Only the length can leak through timing
    /// (`subtle` returns early on a length mismatch); the token's bytes cannot.
    pub fn matches(&self, presented: &[u8]) -> bool {
        self.0.expose_secret().as_bytes().ct_eq(presented).into()
    }
}

/// The org an internal request acts for, after its service token was verified. Built only by
/// its extractor: `401` when no token is configured (fail closed), when the bearer token is
/// missing or wrong, or when [`SERVICE_ORG_HEADER`] is missing or not a UUID.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ServiceOrgBinding {
    pub org_id: Uuid,
}

impl FromRequestParts<AppState> for ServiceOrgBinding {
    type Rejection = Unauthenticated;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let expected = state.service_token().ok_or(Unauthenticated)?;
        let presented = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| bearer(v.as_bytes()))
            .ok_or(Unauthenticated)?;
        if !expected.matches(presented) {
            return Err(Unauthenticated);
        }
        let org_id = parts
            .headers
            .get(SERVICE_ORG_HEADER)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| Uuid::parse_str(s.trim()).ok())
            .ok_or(Unauthenticated)?;
        tracing::Span::current().record("org.id", tracing::field::display(org_id));
        Ok(Self { org_id })
    }
}

/// The credential of an `Authorization: Bearer <token>` value (scheme case-insensitive,
/// surrounding whitespace trimmed, empty refused). The one bearer parser: the gateway uses it for
/// agent tokens too.
pub fn bearer(value: &[u8]) -> Option<&[u8]> {
    const SCHEME: &[u8] = b"bearer ";
    let (scheme, rest) = value.split_at_checked(SCHEME.len())?;
    scheme
        .eq_ignore_ascii_case(SCHEME)
        .then(|| rest.trim_ascii())
        .filter(|t| !t.is_empty())
}

/// The `WWW-Authenticate` challenge of a refused bearer request: `Bearer`, then
/// `error="invalid_token"` when a token was presented and `resource_metadata="<url>"` when the
/// endpoint publishes protected-resource metadata, joined with `", "`. A value that is not a valid
/// header falls back to the bare scheme. The one builder for the hub and the gateway `/mcp`.
pub fn bearer_challenge(
    token_presented: bool,
    resource_metadata: Option<&str>,
) -> axum::http::HeaderValue {
    let mut params = Vec::new();
    if token_presented {
        params.push(r#"error="invalid_token""#.to_owned());
    }
    if let Some(url) = resource_metadata {
        params.push(format!(r#"resource_metadata="{url}""#));
    }
    let value = if params.is_empty() {
        "Bearer".to_owned()
    } else {
        format!("Bearer {}", params.join(", "))
    };
    axum::http::HeaderValue::from_str(&value)
        .unwrap_or_else(|_| axum::http::HeaderValue::from_static("Bearer"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bearer_challenge_is_byte_identical_to_the_old_forms() {
        let u = "https://hub.example/.well-known/oauth-protected-resource";
        // Hub, as built before: with and without a presented token.
        assert_eq!(
            bearer_challenge(true, Some(u)).as_bytes(),
            format!(r#"Bearer error="invalid_token", resource_metadata="{u}""#).as_bytes()
        );
        assert_eq!(
            bearer_challenge(false, Some(u)).as_bytes(),
            format!(r#"Bearer resource_metadata="{u}""#).as_bytes()
        );
        // Gateway, as built before.
        assert_eq!(
            bearer_challenge(true, None).as_bytes(),
            br#"Bearer error="invalid_token""#
        );
        assert_eq!(bearer_challenge(false, None).as_bytes(), b"Bearer");
        // An invalid header value falls back to the bare scheme.
        assert_eq!(bearer_challenge(false, Some("a\nb")).as_bytes(), b"Bearer");
    }

    #[test]
    fn bearer_parses_the_scheme_case_insensitively() {
        assert_eq!(bearer(b"Bearer abc"), Some(&b"abc"[..]));
        assert_eq!(bearer(b"bearer  abc "), Some(&b"abc"[..]));
        assert_eq!(bearer(b"Basic abc"), None);
        assert_eq!(bearer(b"Bearer "), None);
        assert_eq!(bearer(b"Bearer"), None);
    }

    #[test]
    fn service_token_matches_only_the_exact_value() {
        let t = ServiceToken::new(SecretString::from("0123456789abcdef0123456789abcdef"));
        assert!(t.matches(b"0123456789abcdef0123456789abcdef"));
        assert!(!t.matches(b"0123456789abcdef0123456789abcdeF"));
        assert!(!t.matches(b"0123456789abcdef0123456789abcde"));
        assert!(!t.matches(b""));
    }
}

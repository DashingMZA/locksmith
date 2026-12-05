//! Gateway bindings as org data (change g1-multi-tenant-gateway, owner decision GW-1): which
//! secret may go to which upstream, and how the shared gateway injects it.
//!
//! The rules mirror the gateway's own checks (`services/gateway/src/config.rs`, `git.rs`,
//! `aws_policy.rs`) and are stricter where the shared gateway is: no plain `http`, no fields the
//! gateway does not know. The gateway validates the whole document again, so a row that slipped
//! past these rules would make the org's agents get `503`, never reach an upstream.
//!
//! Never a secret value: a template holds the `{secret}` placeholder, not the secret. An error
//! names a field, never what was sent.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::problem::ApiError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
#[schema(as = GatewayBindingKind)]
pub enum BindingKind {
    /// Relay (`binding` in the gateway's document).
    Http,
    /// Git over `/git/...` (`git_binding`).
    Git,
    /// AWS credential vending (`aws_binding`).
    Aws,
    /// An upstream MCP server at `/mcp/upstream/{name}` (`mcp_upstream`).
    Mcp,
}

impl BindingKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Http => "http",
            Self::Git => "git",
            Self::Aws => "aws",
            Self::Mcp => "mcp",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        [Self::Http, Self::Git, Self::Aws, Self::Mcp]
            .into_iter()
            .find(|k| k.as_str() == s)
    }
}

fn invalid(field: &str, rule: &str) -> ApiError {
    ApiError::validation(format!("`{field}` {rule}"))
}

/// A hyphenated UUID, in any letter case.
pub fn uuid_text(s: &str) -> Option<Uuid> {
    (s.len() == 36).then(|| Uuid::try_parse(s).ok()).flatten()
}

fn secret_id(field: &str, s: &str) -> Result<Uuid, ApiError> {
    uuid_text(s).ok_or_else(|| invalid(field, "must be a UUID"))
}

fn has_control(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// Unique in the org; for `mcp` it is also the upstream's path segment.
pub fn name(s: &str) -> Result<(), ApiError> {
    let mut bytes = s.bytes();
    let first = bytes.next();
    let ok = s.len() <= 32
        && first.is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if ok {
        Ok(())
    } else {
        Err(invalid(
            "name",
            "must be 1 to 32 lowercase letters, digits or hyphens, not starting with a hyphen",
        ))
    }
}

/// The gateway's `valid_header_name`: ASCII letters, digits and hyphens.
fn header(field: &str, s: &str) -> Result<(), ApiError> {
    let ok =
        (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if ok {
        Ok(())
    } else {
        Err(invalid(field, "must be 1 to 64 letters, digits or hyphens"))
    }
}

/// Exactly one `{secret}` and no control character.
fn template(field: &str, s: &str) -> Result<(), ApiError> {
    if s.is_empty() || s.chars().count() > 512 {
        return Err(invalid(field, "must be 1 to 512 characters"));
    }
    if s.matches("{secret}").count() != 1 {
        return Err(invalid(field, "must hold {secret} exactly once"));
    }
    if has_control(s) {
        return Err(invalid(field, "must not hold a control character"));
    }
    Ok(())
}

fn version(field: &str, v: Option<u32>) -> Result<(), ApiError> {
    match v {
        Some(0) => Err(invalid(field, "must be at least 1")),
        _ => Ok(()),
    }
}

/// A public `https` URL with a host and no credentials, query or fragment.
fn https_url(s: &str) -> Option<url::Url> {
    let u = url::Url::parse(s).ok()?;
    let plain = u.scheme() == "https"
        && u.host_str().is_some_and(|h| !h.is_empty())
        && u.username().is_empty()
        && u.password().is_none()
        && u.query().is_none()
        && u.fragment().is_none();
    plain.then_some(u)
}

/// `https://host[:port]`: no path, no wildcard. Returns the host.
pub fn origin(field: &str, s: &str) -> Result<String, ApiError> {
    let bad = || invalid(field, "must be an https origin with no path");
    if s.len() > 512 || s.contains('*') {
        return Err(bad());
    }
    let u = https_url(s).filter(|u| u.path() == "/").ok_or_else(bad)?;
    u.host_str().map(str::to_owned).ok_or_else(bad)
}

/// Relay: the secret goes to one origin, in one header.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HttpSpec {
    pub secret_id: String,
    pub origin: String,
    pub header: String,
    pub template: String,
}

impl HttpSpec {
    /// Checks every field and lower-cases the secret id. `at` prefixes the field names
    /// (`spec.` for a binding, nothing for a pin request).
    pub fn checked(mut self, at: &str) -> Result<Self, ApiError> {
        let id = secret_id(&format!("{at}secret_id"), &self.secret_id)?;
        self.secret_id = id.to_string();
        origin(&format!("{at}origin"), &self.origin)?;
        header(&format!("{at}header"), &self.header)?;
        template(&format!("{at}template"), &self.template)?;
        Ok(self)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum GitService {
    Fetch,
    Push,
}

/// `plain_http` and private hosts are not offered.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct GitSpec {
    secret_id: String,
    host: String,
    repo_prefix: String,
    services: Vec<GitService>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<u32>,
}

impl GitSpec {
    fn checked(mut self) -> Result<Self, ApiError> {
        self.secret_id = secret_id("spec.secret_id", &self.secret_id)?.to_string();
        let host_ok = (1..=253).contains(&self.host.len())
            && self
                .host
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'));
        if !host_ok {
            return Err(invalid("spec.host", "must be a lowercase host name"));
        }
        let segment = |p: &str| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        };
        let parts: Vec<&str> = self.repo_prefix.split('/').collect();
        if self.repo_prefix.len() > 201 || parts.len() > 2 || !parts.into_iter().all(segment) {
            return Err(invalid("spec.repo_prefix", "must be owner or owner/repo"));
        }
        let distinct: BTreeSet<GitService> = self.services.iter().copied().collect();
        if self.services.is_empty() || distinct.len() != self.services.len() {
            return Err(invalid(
                "spec.services",
                "must hold fetch, push or both, each once",
            ));
        }
        if self.port == Some(0) {
            return Err(invalid("spec.port", "must be 1 to 65535"));
        }
        version("spec.version", self.version)?;
        Ok(self)
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AwsSpec {
    secret_id: String,
    role_arn: String,
    region: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    external_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vend: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    unrestricted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_duration_secs: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<u32>,
}

/// `arn:aws[partition]:iam::<12 digits>:role/<path and name>`.
fn role_arn(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("arn:aws") else {
        return false;
    };
    let Some((partition, rest)) = rest.split_once(":iam::") else {
        return false;
    };
    let Some((account, role)) = rest.split_once(":role/") else {
        return false;
    };
    s.len() <= 600
        && partition
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b == b'-')
        && account.len() == 12
        && account.bytes().all(|b| b.is_ascii_digit())
        && (1..=512).contains(&role.len())
        && role
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+=,.@_/-".contains(&b))
}

/// Two or more lowercase-alphanumeric parts joined by hyphens (`eu-west-1`).
fn region(s: &str) -> bool {
    let mut parts = s.split('-');
    let word = |p: &str| {
        !p.is_empty()
            && p.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    };
    s.len() <= 32 && parts.clone().count() >= 2 && parts.all(word)
}

impl AwsSpec {
    fn checked(mut self) -> Result<Self, ApiError> {
        self.secret_id = secret_id("spec.secret_id", &self.secret_id)?.to_string();
        if !role_arn(&self.role_arn) {
            return Err(invalid("spec.role_arn", "must be an IAM role ARN"));
        }
        if !region(&self.region) {
            return Err(invalid("spec.region", "must be an AWS region"));
        }
        if let Some(id) = &self.external_id {
            let n = id.chars().count();
            if !(2..=1224).contains(&n) || has_control(id) {
                return Err(invalid(
                    "spec.external_id",
                    "must be 2 to 1224 characters with no control character",
                ));
            }
        }
        if self
            .max_duration_secs
            .is_some_and(|d| !(900..=3600).contains(&d))
        {
            return Err(invalid("spec.max_duration_secs", "must be 900 to 3600"));
        }
        version("spec.version", self.version)?;
        Ok(self)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Decision {
    Allow,
    Hide,
    Deny,
    Hold,
}

/// The upstream's name is the binding's name.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct McpSpec {
    url: String,
    secret_id: String,
    header: String,
    template: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    default: Option<Decision>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tools: Option<BTreeMap<String, Decision>>,
}

impl McpSpec {
    fn checked(mut self) -> Result<Self, ApiError> {
        if self.url.len() > 2048 || https_url(&self.url).is_none() {
            return Err(invalid(
                "spec.url",
                "must be an https URL with no credentials, query or fragment",
            ));
        }
        self.secret_id = secret_id("spec.secret_id", &self.secret_id)?.to_string();
        header("spec.header", &self.header)?;
        template("spec.template", &self.template)?;
        version("spec.version", self.version)?;
        if let Some(tools) = &self.tools {
            let tool = |k: &String| {
                (1..=128).contains(&k.len())
                    && k.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
            };
            if tools.len() > 500 || !tools.keys().all(tool) {
                return Err(invalid(
                    "spec.tools",
                    "must hold at most 500 rules, with tool names of [A-Za-z0-9_.-]{1,128}",
                ));
            }
        }
        Ok(self)
    }
}

/// A checked spec, as it is stored, and the secret it binds.
#[derive(Debug)]
pub struct Spec {
    pub json: Value,
    pub secret_id: Uuid,
}

/// Parse `spec` as `kind`'s spec. An unknown field, a missing one or a wrong type is a `400`
/// that names the kind; a field that breaks a rule is a `400` that names the field.
pub fn parse(kind: BindingKind, spec: Map<String, Value>) -> Result<Spec, ApiError> {
    fn shaped<T: serde::de::DeserializeOwned>(kind: BindingKind, v: Value) -> Result<T, ApiError> {
        serde_json::from_value(v).map_err(|_| {
            ApiError::validation(format!(
                "`spec` does not have the fields of a {} binding",
                kind.as_str()
            ))
        })
    }
    fn stored<T: Serialize>(spec: &T, secret: &str) -> Result<Spec, ApiError> {
        let json = serde_json::to_value(spec)
            .map_err(|_| ApiError::bare(crate::problem::Kind::Internal))?;
        let secret_id =
            uuid_text(secret).ok_or_else(|| ApiError::bare(crate::problem::Kind::Internal))?;
        Ok(Spec { json, secret_id })
    }
    let v = Value::Object(spec);
    match kind {
        BindingKind::Http => {
            let s = shaped::<HttpSpec>(kind, v)?.checked("spec.")?;
            stored(&s, &s.secret_id)
        }
        BindingKind::Git => {
            let s = shaped::<GitSpec>(kind, v)?.checked()?;
            stored(&s, &s.secret_id)
        }
        BindingKind::Aws => {
            let s = shaped::<AwsSpec>(kind, v)?.checked()?;
            stored(&s, &s.secret_id)
        }
        BindingKind::Mcp => {
            let s = shaped::<McpSpec>(kind, v)?.checked()?;
            stored(&s, &s.secret_id)
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const SECRET: &str = "22222222-2222-4222-8222-222222222222";

    fn check(kind: BindingKind, spec: Value) -> Result<Value, String> {
        let Value::Object(map) = spec else {
            panic!("a spec is an object")
        };
        parse(kind, map)
            .map(|s| s.json)
            .map_err(|e| e.detail.unwrap_or_default())
    }

    fn http(change: impl FnOnce(&mut Value)) -> Result<Value, String> {
        let mut spec = json!({
            "secret_id": SECRET, "origin": "https://api.example.com",
            "header": "Authorization", "template": "Bearer {secret}",
        });
        change(&mut spec);
        check(BindingKind::Http, spec)
    }

    #[test]
    fn a_relay_binding_is_kept_as_sent_with_a_lowercase_secret_id() {
        let upper = SECRET.replace('2', "A");
        let got = http(|s| s["secret_id"] = json!(upper)).unwrap();
        assert_eq!(got["secret_id"], upper.to_lowercase());
        assert_eq!(got["origin"], "https://api.example.com");
        assert!(http(|s| s["origin"] = json!("https://api.example.com:8443")).is_ok());
    }

    #[test]
    fn an_origin_is_https_with_no_path_credentials_query_or_wildcard() {
        for bad in [
            "http://api.example.com",
            "https://api.example.com/v1",
            "https://user:pw@api.example.com",
            "https://api.example.com?x=1",
            "https://api.example.com#top",
            "https://*.example.com",
            "api.example.com",
            "",
        ] {
            let e = http(|s| s["origin"] = json!(bad)).unwrap_err();
            assert_eq!(
                e, "`spec.origin` must be an https origin with no path",
                "{bad}"
            );
        }
    }

    #[test]
    fn a_header_and_a_template_follow_the_gateways_rules() {
        for bad in ["", "X Header", "X_Header", &"h".repeat(65)] {
            assert!(http(|s| s["header"] = json!(bad)).is_err(), "{bad}");
        }
        for bad in [
            "Bearer",
            "{secret} {secret}",
            "Bearer {secret}\n",
            "",
            &format!("{}{{secret}}", "x".repeat(512)),
        ] {
            assert!(http(|s| s["template"] = json!(bad)).is_err(), "{bad:?}");
        }
        assert!(http(|s| s["template"] = json!("{secret}")).is_ok());
    }

    #[test]
    fn an_unknown_missing_or_mistyped_field_names_the_kind_and_nothing_sent() {
        let wrong = "`spec` does not have the fields of a http binding";
        assert_eq!(
            http(|s| s["extra"] = json!("canary-value")).unwrap_err(),
            wrong
        );
        assert_eq!(http(|s| s["header"] = json!(7)).unwrap_err(), wrong);
        let no_origin = json!({ "secret_id": SECRET, "header": "A", "template": "{secret}" });
        assert_eq!(check(BindingKind::Http, no_origin).unwrap_err(), wrong);
        let e = http(|s| s["secret_id"] = json!("canary-value")).unwrap_err();
        assert_eq!(e, "`spec.secret_id` must be a UUID");
        // The simple form of a UUID is not the hyphenated one.
        assert!(http(|s| s["secret_id"] = json!(SECRET.replace('-', ""))).is_err());
    }

    fn git(change: impl FnOnce(&mut Value)) -> Result<Value, String> {
        let mut spec = json!({
            "secret_id": SECRET, "host": "github.com", "repo_prefix": "acme/app",
            "services": ["fetch", "push"],
        });
        change(&mut spec);
        check(BindingKind::Git, spec)
    }

    #[test]
    fn a_git_binding_names_a_host_an_owner_or_repo_and_services_once() {
        let got = git(|_| {}).unwrap();
        assert!(got.get("port").is_none() && got.get("version").is_none());
        assert!(git(|s| s["repo_prefix"] = json!("acme")).is_ok());
        assert_eq!(git(|s| s["port"] = json!(8443)).unwrap()["port"], 8443);
        for (field, bad) in [
            ("host", json!("GitHub.com")),
            ("host", json!("")),
            ("repo_prefix", json!("acme/app/extra")),
            ("repo_prefix", json!("acme/..")),
            ("repo_prefix", json!("")),
            ("services", json!([])),
            ("services", json!(["fetch", "fetch"])),
            ("services", json!(["clone"])),
            ("port", json!(0)),
            ("port", json!(70000)),
            ("version", json!(0)),
            ("plain_http", json!(true)),
        ] {
            assert!(git(|s| s[field] = bad.clone()).is_err(), "{field} {bad}");
        }
    }

    fn aws(change: impl FnOnce(&mut Value)) -> Result<Value, String> {
        let mut spec = json!({
            "secret_id": SECRET, "role_arn": "arn:aws:iam::123456789012:role/deploy",
            "region": "eu-west-1",
        });
        change(&mut spec);
        check(BindingKind::Aws, spec)
    }

    #[test]
    fn an_aws_binding_names_a_role_a_region_and_bounded_options() {
        assert!(aws(|_| {}).is_ok());
        assert!(
            aws(|s| s["role_arn"] = json!("arn:aws-us-gov:iam::123456789012:role/a/b")).is_ok()
        );
        let full = aws(|s| {
            s["external_id"] = json!("ext-1");
            s["vend"] = json!(true);
            s["max_duration_secs"] = json!(900);
            s["version"] = json!(3);
        });
        assert_eq!(full.unwrap()["max_duration_secs"], 900);
        for (field, bad) in [
            ("role_arn", json!("arn:aws:iam::12345:role/deploy")),
            ("role_arn", json!("arn:aws:iam::123456789012:user/deploy")),
            ("role_arn", json!("arn:aws:iam::123456789012:role/")),
            ("role_arn", json!("arn:aws:iam::123456789012:role/a b")),
            ("region", json!("euwest1")),
            ("region", json!("EU-west-1")),
            ("region", json!("eu--west")),
            ("external_id", json!("x")),
            ("external_id", json!("a\u{7}b")),
            ("max_duration_secs", json!(899)),
            ("max_duration_secs", json!(3601)),
        ] {
            assert!(aws(|s| s[field] = bad.clone()).is_err(), "{field} {bad}");
        }
    }

    fn mcp(change: impl FnOnce(&mut Value)) -> Result<Value, String> {
        let mut spec = json!({
            "url": "https://mcp.example.com/v1/mcp", "secret_id": SECRET,
            "header": "Authorization", "template": "Bearer {secret}",
        });
        change(&mut spec);
        check(BindingKind::Mcp, spec)
    }

    #[test]
    fn an_mcp_upstream_is_an_https_url_with_tool_rules() {
        assert!(mcp(|_| {}).is_ok());
        let ruled = mcp(|s| {
            s["default"] = json!("hide");
            s["tools"] = json!({ "search.docs": "allow", "delete_all": "deny" });
        });
        assert_eq!(ruled.unwrap()["tools"]["delete_all"], "deny");
        for (field, bad) in [
            ("url", json!("http://mcp.example.com/mcp")),
            ("url", json!("https://mcp.example.com/mcp?token=x")),
            ("url", json!("https://u:p@mcp.example.com/mcp")),
            ("default", json!("maybe")),
            ("tools", json!({ "bad name": "allow" })),
            ("tools", json!({ "ok": "maybe" })),
        ] {
            assert!(mcp(|s| s[field] = bad.clone()).is_err(), "{field} {bad}");
        }
        let many: Map<String, Value> = (0..501)
            .map(|i| (format!("t{i}"), json!("allow")))
            .collect();
        assert!(mcp(|s| s["tools"] = Value::Object(many)).is_err());
    }

    #[test]
    fn a_name_is_a_short_lowercase_slug() {
        for ok in ["a", "github", "my-api-2", &"a".repeat(32)] {
            assert!(name(ok).is_ok(), "{ok}");
        }
        for bad in ["", "-a", "A", "a_b", "a.b", &"a".repeat(33)] {
            assert!(name(bad).is_err(), "{bad}");
        }
    }
}

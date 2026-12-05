//! The core's settings inside `locksmith-server`.
//!
//! The API reads its own variables exactly as `locksmith-api` does. The core reads the
//! `LOCKSMITH_CORE_*` variables `locksmith-core` reads, with two differences:
//!
//! - **The listener is opt-in.** `LOCKSMITH_CORE_BIND` unset means the core's routes are not
//!   served at all, and then `LOCKSMITH_CORE_SERVICE_TOKEN` is not needed. Set, it must be a
//!   loopback address and the service token is required, as for `locksmith-core`.
//! - **Shared settings fall back to the API's variable**, so one process is not configured
//!   twice with the same value. An explicit `LOCKSMITH_CORE_*` variable always wins. See
//!   [`FALLBACKS`].
//!
//! `LOCKSMITH_CORE_SEAL_SIGNING_KEY` has no fallback: the API has no such key.

use std::net::SocketAddr;

use ls_control_plane::config as api;
use ls_core_service::config::{self as core, Config, ConfigError};

/// `(the core's variable, the API's variable it falls back to)`.
///
/// The database URL is the same `locksmith_app` role, the agent signing key is the same key,
/// and the AWS KMS key must be the same for the gateway to open what the core wrapped.
pub const FALLBACKS: &[(&str, &str)] = &[
    (core::ENV_DATABASE_URL, api::ENV_DATABASE_URL),
    (core::ENV_AGENT_SIGNING_KEY, api::ENV_AGENT_SIGNING_KEY),
    (
        core::ENV_WORKLOAD_ALLOW_PRIVATE_ISSUERS,
        api::ENV_WORKLOAD_ALLOW_PRIVATE_ISSUERS,
    ),
];

/// The AWS KMS variables: taken from the API's only when the core has no OpenBao wrap token
/// (the core refuses both together).
const AWS_FALLBACKS: &[(&str, &str)] = &[
    (core::ENV_AWS_KMS_KEY_ARN, api::ENV_AWS_KMS_KEY_ARN),
    (core::ENV_AWS_KMS_KEY_NAME, api::ENV_AWS_KMS_KEY_NAME),
    (core::ENV_AWS_KMS_KEY_VERSION, api::ENV_AWS_KMS_KEY_VERSION),
];

/// No `Debug`, `Display` or `Clone`: the core's configuration holds secrets.
pub struct CoreSettings {
    pub config: Config,
    /// Where to serve the core's routes. `None`: nowhere.
    pub listen: Option<SocketAddr>,
}

impl CoreSettings {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|k| std::env::var(k).ok())
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let set = |var: &str| get(var).filter(|v| !v.trim().is_empty());
        let listen = match set(core::ENV_BIND) {
            None => None,
            Some(v) => Some(
                v.trim()
                    .parse::<SocketAddr>()
                    .ok()
                    .filter(|a| a.ip().is_loopback())
                    .ok_or(ConfigError::Invalid(core::ENV_BIND))?,
            ),
        };
        // Never served without a listener, so no caller needs to know it: a random token
        // stands in when none is configured.
        let unserved_token = listen.is_none().then(|| {
            format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            )
        });
        let openbao_token =
            set(core::ENV_OPENBAO_TOKEN).is_some() || set(core::ENV_DEK_TOKEN).is_some();
        let own_dek = set(core::ENV_DEK_TOKEN).is_some();
        let lookup = |var: &str| -> Option<String> {
            if let Some(v) = set(var) {
                return Some(v);
            }
            if var == core::ENV_BIND {
                return None;
            }
            if var == core::ENV_SERVICE_TOKEN {
                return unserved_token.clone();
            }
            if var == core::ENV_OPENBAO_ADDR {
                return openbao_token.then(|| set(api::ENV_OPENBAO_ADDR)).flatten();
            }
            FALLBACKS
                .iter()
                .chain(AWS_FALLBACKS.iter().filter(|_| !own_dek))
                .find(|(c, _)| *c == var)
                .and_then(|(_, a)| set(a))
        };
        let config = Config::from_lookup(lookup)?;
        Ok(Self { config, listen })
    }
}

#[cfg(test)]
mod tests {
    use secrecy::ExposeSecret as _;

    use super::*;

    fn settings(
        vars: &'static [(&'static str, &'static str)],
    ) -> Result<CoreSettings, ConfigError> {
        CoreSettings::from_lookup(|k| {
            vars.iter()
                .find(|(n, _)| *n == k)
                .map(|(_, v)| (*v).to_owned())
        })
    }

    #[test]
    fn with_nothing_set_the_core_is_not_served_and_needs_no_token() {
        let s = settings(&[]).unwrap();
        assert!(s.listen.is_none());
        // A stand-in token nobody is told, different every time.
        let other = settings(&[]).unwrap();
        let (a, b) = (
            s.config.service_token.expose_secret(),
            other.config.service_token.expose_secret(),
        );
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(s.config.seal_signing_key.is_none());
    }

    #[test]
    fn a_listener_needs_the_service_token_and_a_loopback_address() {
        assert_eq!(
            settings(&[(core::ENV_BIND, "127.0.0.1:8090")]).err(),
            Some(ConfigError::Missing(core::ENV_SERVICE_TOKEN))
        );
        for bad in [
            &[
                (core::ENV_BIND, "0.0.0.0:8090"),
                (core::ENV_SERVICE_TOKEN, "t"),
            ],
            &[
                (core::ENV_BIND, "10.0.0.5:8090"),
                (core::ENV_SERVICE_TOKEN, "t"),
            ],
            &[(core::ENV_BIND, "nope"), (core::ENV_SERVICE_TOKEN, "t")],
        ] {
            assert_eq!(
                settings(bad).err(),
                Some(ConfigError::Invalid(core::ENV_BIND))
            );
        }
        let s = settings(&[
            (core::ENV_BIND, "[::1]:8090"),
            (core::ENV_SERVICE_TOKEN, "tok"),
        ])
        .unwrap();
        assert_eq!(s.listen, Some("[::1]:8090".parse().unwrap()));
        assert_eq!(s.config.service_token.expose_secret(), "tok");
    }

    #[test]
    fn shared_settings_fall_back_to_the_api_variables() {
        let s = settings(&[
            (api::ENV_DATABASE_URL, "postgres://app@db/locksmith"),
            (api::ENV_AGENT_SIGNING_KEY, "api-agent-seed"),
            (
                api::ENV_AWS_KMS_KEY_ARN,
                "arn:aws:kms:us-east-1:111122223333:key/k",
            ),
            (api::ENV_AWS_KMS_KEY_NAME, "cloud"),
            (api::ENV_AWS_KMS_KEY_VERSION, "3"),
            (core::ENV_AWS_REGION, "us-east-1"),
            (core::ENV_SEAL_SIGNING_KEY, "seal-seed"),
        ])
        .unwrap();
        let c = s.config;
        assert_eq!(
            c.database_url.unwrap().expose_secret(),
            "postgres://app@db/locksmith"
        );
        assert_eq!(
            c.agent_signing_key.unwrap().expose_secret(),
            "api-agent-seed"
        );
        assert_eq!(c.seal_signing_key.unwrap().expose_secret(), "seal-seed");
        let kms = c.aws_kms.unwrap();
        assert_eq!(
            (kms.key_arn.as_str(), kms.key.as_str(), kms.key_version),
            ("arn:aws:kms:us-east-1:111122223333:key/k", "cloud", 3)
        );
        assert!(c.dek_kms.is_none());
    }

    #[test]
    fn a_core_variable_wins_over_the_api_one() {
        let s = settings(&[
            (api::ENV_DATABASE_URL, "postgres://app@db/api"),
            (core::ENV_DATABASE_URL, "postgres://app@db/core"),
            (api::ENV_AGENT_SIGNING_KEY, "api-seed"),
            (core::ENV_AGENT_SIGNING_KEY, "core-seed"),
        ])
        .unwrap();
        assert_eq!(
            s.config.database_url.unwrap().expose_secret(),
            "postgres://app@db/core"
        );
        assert_eq!(
            s.config.agent_signing_key.unwrap().expose_secret(),
            "core-seed"
        );
    }

    #[test]
    fn openbao_for_the_core_uses_the_api_address_and_not_its_aws_key() {
        // The API's OpenBao address alone configures nothing for the core: it has no token of its own.
        let s = settings(&[(api::ENV_OPENBAO_ADDR, "http://bao:8200")]).unwrap();
        assert!(s.config.dek_kms.is_none() && s.config.checkpoint_kms.is_none());
        // With the core's wrap token, the address is shared and the API's AWS key is left alone.
        let s = settings(&[
            (api::ENV_OPENBAO_ADDR, "http://bao:8200"),
            (core::ENV_DEK_TOKEN, "wrap-only"),
            (
                api::ENV_AWS_KMS_KEY_ARN,
                "arn:aws:kms:us-east-1:111122223333:key/k",
            ),
            (core::ENV_AWS_REGION, "us-east-1"),
        ])
        .unwrap();
        assert_eq!(s.config.dek_kms.unwrap().addr, "http://bao:8200");
        assert!(s.config.aws_kms.is_none());
    }
}

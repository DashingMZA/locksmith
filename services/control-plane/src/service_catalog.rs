//! Known services (owner decision GW-2): a secret saved with a service's id gets that service's
//! relay binding, so it never waits for a first-use pin.
//!
//! The console detects the service from the value's prefix before it seals and sends the id
//! only. The origin, header and template always come from this catalog, never from a client.
//! `service_catalog.json` holds the same entries as the console's
//! `packages/service-catalog` (which also has the prefixes and labels); that package's test
//! fails when the two disagree.

use std::sync::LazyLock;

use serde::Deserialize;

use crate::gateway_binding_spec::HttpSpec;

/// One known service: where its secret may go, and in which header.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Service {
    /// Stable id; also the prefix of the binding's name.
    pub id: String,
    /// `https://host`, no path.
    pub origin: String,
    pub header: String,
    /// Holds `{secret}` exactly once.
    pub template: String,
}

impl Service {
    /// The relay spec that binds `secret_id` to this service.
    pub fn spec(&self, secret_id: uuid::Uuid) -> HttpSpec {
        HttpSpec {
            secret_id: secret_id.to_string(),
            origin: self.origin.clone(),
            header: self.header.clone(),
            template: self.template.clone(),
        }
    }
}

static CATALOG: LazyLock<Vec<Service>> = LazyLock::new(|| {
    // The file is compiled in and checked by `catalog_is_valid`; a build with a broken file
    // has an empty catalog, so every service id is refused.
    serde_json::from_str(include_str!("service_catalog.json")).unwrap_or_default()
});

/// The catalog entry `id` names.
pub fn by_id(id: &str) -> Option<&'static Service> {
    CATALOG.iter().find(|s| s.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_is_valid() {
        assert!(CATALOG.len() >= 13);
        let secret = uuid::Uuid::from_u128(7);
        for s in CATALOG.iter() {
            assert!(
                s.id.len() <= 25,
                "{}: the binding name adds 7 characters",
                s.id
            );
            crate::gateway_binding_spec::name(&format!("{}-000000", s.id)).unwrap();
            s.spec(secret).checked("").unwrap();
        }
        let mut ids: Vec<_> = CATALOG.iter().map(|s| s.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
    }

    #[test]
    fn finds_by_id_only() {
        assert_eq!(by_id("github").unwrap().origin, "https://api.github.com");
        assert!(by_id("GitHub").is_none());
        assert!(by_id("").is_none());
    }
}

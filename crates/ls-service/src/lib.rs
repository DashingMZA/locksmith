//! What every Locksmith Rust service shares and nothing more: telemetry (OTLP export with the
//! redaction rules of design decision 12), readiness gates, and bearer parsing and challenges.
//! No database, no HTTP routes and no product logic, so a service that links it (the gateway)
//! carries none of the control plane's code (architecture change list, item 9).

pub mod auth;
pub mod readiness;
pub mod telemetry;

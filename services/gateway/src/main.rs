use std::process::ExitCode;
use std::sync::Arc;

use std::time::Duration;

use ls_envelope::{AwsCredentials, AwsKms, BaoToken, OpenBaoTransit, WrapKeyId};
use ls_gateway::agent_access::{AccessCheck, HEARTBEAT};
use ls_gateway::app::{self, AppState};
use ls_gateway::audit::HttpAudit;
use ls_gateway::auth::{AgentAuth, HttpJwks, JwksSettings};
use ls_gateway::aws_sign::AwsSigner;
use ls_gateway::bindings_publish;
use ls_gateway::config::{self, Config, UnwrapConfig};
use ls_gateway::decrypt::{CacheSettings, ControlPlane, Decryptor, DekCache, Unwrapper};
use ls_gateway::egress::SystemResolver;
use ls_gateway::grants::{GrantCache, GrantCacheSettings};
use ls_gateway::mcp_clients::ClientsCache;
use ls_gateway::mcp_endpoint::McpEndpoint;
use ls_gateway::mcp_settings::SettingsCache;
use ls_gateway::pg::{Connector, PgListener, PgListenerOptions, PgRelayUpstream, tls_acceptor};
use ls_gateway::relay::{Relay, RelayOptions};
use ls_gateway::ssm_env::SsmEnv;
use ls_gateway::ttl::MAX_CACHE_TTL;
use ls_gateway::upkeep::Upkeep;
use ls_service::readiness::{Readiness, ReadyFlag};
use ls_service::telemetry;
use secrecy::ExposeSecret;
use tracing_subscriber::EnvFilter;

/// OTel `service.name` for the gateway's spans and logs.
const SERVICE_NAME: &str = "locksmith-gateway";
/// How often expired DEKs are purged from the cache (the TTL is 60 s).
const CACHE_SWEEP: Duration = Duration::from_secs(10);

fn env_filter() -> EnvFilter {
    // rmcp logs whole tool results at debug; capped so a short-lived credential never reaches a
    // log line whatever `RUST_LOG` says (m1-remote-mcp task 3.3).
    ls_gateway::mcp_endpoint::cap_rmcp_logs(
        EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
    )
}

#[tokio::main]
async fn main() -> ExitCode {
    // Settings that live in SSM (Lambda): read once, before the configuration loads.
    let ssm = match SsmEnv::load_from_env().await {
        Ok(v) => v,
        Err(e) => {
            tracing_subscriber::fmt()
                .with_env_filter(env_filter())
                .init();
            tracing::error!(error = %e, "settings could not be read from SSM");
            return ExitCode::FAILURE;
        }
    };
    let config = match Config::from_lookup(
        |k| ssm.get(k).or_else(|| std::env::var(k).ok()),
        |path| std::fs::read_to_string(path).ok(),
    ) {
        Ok(c) => c,
        Err(e) => {
            tracing_subscriber::fmt()
                .with_env_filter(env_filter())
                .init();
            tracing::error!(error = %e, "invalid configuration");
            return ExitCode::FAILURE;
        }
    };

    let telemetry = match telemetry::init(
        config.otlp_endpoint.as_deref(),
        env_filter(),
        std::io::stdout,
        &telemetry::Options {
            service_name: SERVICE_NAME,
            ..telemetry::Options::default()
        },
    ) {
        Ok(t) => t,
        Err(_) => return ExitCode::FAILURE,
    };

    // The gateway has no database (AR-3): material, grants, audit and sessions all go through the
    // control plane's internal API. It is ready while it serves.
    let readiness: Arc<dyn Readiness> = Arc::new(ReadyFlag::new(true));

    // Decrypt path (S3 design decision 3): only the gateway's KMS credentials may decrypt.
    // Unwrap accepts any version of the configured key name, so the version here is only nominal.
    let unwrapper: Arc<dyn Unwrapper> = match &config.unwrap {
        UnwrapConfig::OpenBao(openbao) => {
            let Ok(key) = WrapKeyId::new(&openbao.key, 1) else {
                tracing::error!(
                    "environment variable {} has an invalid value",
                    config::ENV_OPENBAO_KEY
                );
                return ExitCode::FAILURE;
            };
            let token = BaoToken::new(openbao.token.expose_secret().to_owned());
            let Ok(transit) = OpenBaoTransit::new(&openbao.addr, key, token) else {
                tracing::error!(
                    "OpenBao client could not be configured ({})",
                    config::ENV_OPENBAO_ADDR
                );
                return ExitCode::FAILURE;
            };
            Arc::new(transit)
        }
        // AWS KMS with the role's credentials from the environment (a Lambda function's role,
        // which needs only `kms:Decrypt` on this key).
        UnwrapConfig::AwsKms(kms) => {
            let Ok(key) = WrapKeyId::new(&kms.key, 1) else {
                tracing::error!(
                    "environment variable {} has an invalid value",
                    config::ENV_AWS_KMS_KEY_NAME
                );
                return ExitCode::FAILURE;
            };
            let built = AwsCredentials::from_env()
                .and_then(|creds| AwsKms::new(&kms.region, &kms.key_arn, key, creds));
            let Ok(aws_kms) = built else {
                tracing::error!(
                    "AWS KMS client could not be configured ({}, AWS credentials)",
                    config::ENV_AWS_KMS_KEY_ARN
                );
                return ExitCode::FAILURE;
            };
            Arc::new(aws_kms)
        }
    };
    // Agent tokens (S4 task 2.1): verified through the control plane's JWKS, cached by kid.
    let Ok(mut jwks) = HttpJwks::new(&config.control_plane_url) else {
        tracing::error!("JWKS client could not be configured");
        return ExitCode::FAILURE;
    };
    let Ok(mut control_plane) = ControlPlane::new(
        config.control_plane_url.clone(),
        config.bindings.org_id,
        config.service_token,
    ) else {
        tracing::error!("control-plane client could not be configured");
        return ExitCode::FAILURE;
    };
    // Behind an AWS_IAM endpoint (a Lambda function URL), every control-plane call is signed.
    if let Some(service) = &config.control_plane_sigv4 {
        let signer = match AwsSigner::from_env(service) {
            Ok(s) => Arc::new(s),
            Err(e) => {
                tracing::error!(error = %e, "control-plane SigV4 could not be configured ({})", config::ENV_CONTROL_PLANE_SIGV4);
                return ExitCode::FAILURE;
            }
        };
        jwks = jwks.with_sigv4(signer.clone());
        control_plane = control_plane.with_sigv4(signer);
    }
    let control_plane = Arc::new(control_plane);
    // T8: every verified token is refused while the org's agents are paused or its session is
    // revoked. The state is cached for one heartbeat (5 s) and refuses everyone when unreadable.
    let auth = Arc::new(
        AgentAuth::new(
            config.bindings.org_id,
            Arc::new(jwks),
            JwksSettings::default(),
        )
        .with_access(
            // Every request refused while paused is recorded in the audit ledger (`agent.refused`).
            AccessCheck::new(control_plane.clone(), HEARTBEAT).with_refusals(control_plane.clone()),
        ),
    );
    // Warm the key cache; a failure here is retried on the first request.
    auth.refresh().await;
    let cache = Arc::new(DekCache::new(CacheSettings::default()));
    // The sessions seen go to the control plane every heartbeat, for the console, and expired
    // DEKs are purged: on timers, or from the request path on a host that freezes the process
    // between requests ([`ls_gateway::upkeep`]).
    let (timers, upkeep) = match config.upkeep {
        config::Upkeep::Timer => (
            vec![
                auth.sessions().spawn(control_plane.clone()),
                cache.spawn_sweeper(CACHE_SWEEP),
            ],
            None,
        ),
        config::Upkeep::Request => (
            Vec::new(),
            Some(Upkeep::new(
                auth.sessions(),
                control_plane.clone(),
                cache.clone(),
            )),
        ),
    };
    let decryptor = Decryptor::new(
        config.bindings.org_id,
        control_plane.clone(),
        unwrapper,
        cache,
    );
    // Grants (S4 task 2.2): read through the internal endpoint with the service token, cached for
    // at most 10 s so a revocation takes effect within that time.
    let grants = Arc::new(GrantCache::new(
        control_plane.clone(),
        GrantCacheSettings::default(),
    ));
    // Audit (S5 task 3.1): relay events go to the org's ledger through the control plane's
    // internal append endpoint, with the same service token.
    // The org's agent MCP tool switches (m1-remote-mcp task 3.4), cached for at most 10 s.
    let tool_settings = Arc::new(SettingsCache::new(control_plane.clone(), MAX_CACHE_TTL));
    // Agent MCP clients and their revoke (task 4.2): recorded on initialize, the revoked set
    // read on every `/mcp` request through a cache of at most 10 s, failing closed.
    let clients = Arc::new(ClientsCache::new(control_plane.clone(), MAX_CACHE_TTL));
    let audit = Arc::new(HttpAudit::new(control_plane.clone()));
    // `/mcp` verifies with the same AgentAuth as `/v1` (one token, one verifier).
    let mcp = McpEndpoint::new(auth.clone(), &config.mcp_allowed_hosts)
        .with_settings_source(tool_settings)
        .with_clients(clients.clone())
        .with_stateless(config.mcp_stateless);
    let binding_count = config.bindings.bindings.len();
    // The static per-tool rules of the MCP upstreams (m2-mcp-gateway task 3.1).
    let tool_policy: Arc<dyn ls_mcp_server::upstream::ToolPolicy> = Arc::new(
        ls_gateway::mcp_upstream::policy::StaticToolPolicy::new(&config.bindings.mcp_upstreams),
    );
    if config.aws_sts_endpoint.is_some() {
        tracing::warn!(
            "{} is set: AWS credentials are requested from a non-AWS STS endpoint (local use only)",
            config::ENV_AWS_STS_ENDPOINT
        );
    }
    let aws = ls_gateway::aws::AwsOptions {
        sts_endpoint: config.aws_sts_endpoint.clone(),
    };
    // Task 6.2: the non-secret inventory goes to the control plane in the background; a failure
    // only logs and never blocks the relay.
    bindings_publish::spawn_publish(control_plane, bindings_publish::summaries(&config.bindings));
    let relay = Relay::new(
        auth,
        grants,
        config.bindings,
        decryptor,
        Arc::new(SystemResolver),
        audit,
        RelayOptions::default(),
    )
    // Short-lived credentials of a revoked agent are refused on `/v1` too (same 10 s cache).
    .with_revoked_agents(clients)
    .with_aws(aws);

    let relay = Arc::new(relay);

    // Postgres listener (D3), off unless LOCKSMITH_GATEWAY_PG_LISTEN is set. TLS is required
    // before startup, so it does not start without a certificate and key.
    let pg_task = match &config.pg_listen {
        None => None,
        Some(pg) => {
            let cert = std::fs::read(&pg.cert_path).ok();
            let key = std::fs::read(&pg.key_path)
                .ok()
                .map(zeroize::Zeroizing::new);
            let (Some(cert), Some(key)) = (cert, key) else {
                tracing::error!(
                    "pg listener TLS files could not be read ({}, {})",
                    config::ENV_PG_TLS_CERT,
                    config::ENV_PG_TLS_KEY
                );
                return ExitCode::FAILURE;
            };
            let tls = match tls_acceptor(&cert, &key) {
                Ok(t) => t,
                Err(e) => {
                    tracing::error!(error = %e, "pg listener TLS setup failed");
                    return ExitCode::FAILURE;
                }
            };
            drop(key);
            let listener = match tokio::net::TcpListener::bind(pg.addr).await {
                Ok(l) => l,
                Err(e) => {
                    tracing::error!(error = %e, "failed to bind pg listen address ({})", config::ENV_PG_LISTEN);
                    return ExitCode::FAILURE;
                }
            };
            let connector = match ls_http::tls_config()
                .ok()
                .and_then(|c| Connector::new(c).ok())
            {
                Some(c) => c,
                None => {
                    tracing::error!("pg upstream TLS client setup failed");
                    return ExitCode::FAILURE;
                }
            };
            let upstream = Arc::new(PgRelayUpstream::new(connector));
            let pg_listener = Arc::new(
                PgListener::new(
                    relay.clone(),
                    tls,
                    upstream.clone(),
                    PgListenerOptions::default(),
                )
                .with_cancel_map(upstream.cancel_map()),
            );
            tracing::info!(addr = %pg.addr, bindings = relay.bindings().pg.len(), "pg listener started");
            Some(tokio::spawn(async move {
                if let Err(e) = pg_listener.serve(listener).await {
                    tracing::error!(error = %e, "pg listener stopped");
                }
            }))
        }
    };

    let mut router = app::build(
        AppState::new(readiness)
            .with_relay(relay)
            .with_mcp(mcp)
            .with_tool_policy(tool_policy),
    );
    if let Some(upkeep) = upkeep {
        router = router.layer(axum::middleware::from_fn_with_state(
            upkeep,
            ls_gateway::upkeep::layer,
        ));
    }
    let listener = match tokio::net::TcpListener::bind(config.bind).await {
        Ok(l) => l,
        Err(e) => {
            tracing::error!(error = %e, "failed to bind listen address ({})", config::ENV_BIND);
            return ExitCode::FAILURE;
        }
    };
    tracing::info!(addr = %config.bind, bindings = binding_count, "locksmith-gateway listening");

    let served = axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await;
    for t in timers {
        t.abort();
    }
    if let Some(t) = pg_task {
        t.abort();
    }
    let _ = tokio::task::spawn_blocking(move || telemetry.shutdown()).await;
    match served {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            tracing::error!(error = %e, "server error");
            ExitCode::FAILURE
        }
    }
}

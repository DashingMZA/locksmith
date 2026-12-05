//! One process, both parts: the core started from its settings answers on its loopback
//! listener behind the service token, and the API built on the core's seal key source answers
//! its probes.

mod common;

use std::sync::Arc;

use axum::body::Body;
use http::{Request, StatusCode, header};
use http_body_util::BodyExt;
use ls_control_plane::app::{self, AppState};
use ls_control_plane::db::{Database, PoolSettings, connect_options};
use ls_control_plane::readiness::ReadyFlag;
use ls_server::config::CoreSettings;
use ls_server::start_core;
use serde_json::Value;
use tower::ServiceExt;

const ENV: &[(&str, &str)] = &[
    ("LOCKSMITH_CORE_BIND", "127.0.0.1:0"),
    ("LOCKSMITH_CORE_SERVICE_TOKEN", common::CORE_TOKEN),
    // The address answers nothing: these tests never wrap.
    ("LOCKSMITH_CORE_OPENBAO_ADDR", "http://127.0.0.1:1"),
    ("LOCKSMITH_CORE_OPENBAO_DEK_TOKEN", "wrap-only"),
];

fn settings(seal_seed: Option<&str>, listen: bool) -> CoreSettings {
    let seed = seal_seed.map(str::to_owned);
    CoreSettings::from_lookup(|k| match k {
        "LOCKSMITH_CORE_SEAL_SIGNING_KEY" => seed.clone(),
        "LOCKSMITH_CORE_BIND" if !listen => None,
        _ => ENV
            .iter()
            .find(|(n, _)| *n == k)
            .map(|(_, v)| (*v).to_owned()),
    })
    .expect("valid settings")
}

/// One request over TCP: status and JSON body (null when there is none).
async fn get(addr: std::net::SocketAddr, path: &str, token: Option<&str>) -> (StatusCode, Value) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let auth = token
        .map(|t| format!("Authorization: Bearer {t}\r\n"))
        .unwrap_or_default();
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream
        .write_all(
            format!("GET {path} HTTP/1.1\r\nHost: core\r\nConnection: close\r\n{auth}\r\n")
                .as_bytes(),
        )
        .await
        .unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.unwrap();
    let text = String::from_utf8(raw).unwrap();
    let status = text.split(' ').nth(1).unwrap().parse::<u16>().unwrap();
    let body = text.split_once("\r\n\r\n").map_or("", |(_, b)| b);
    (
        StatusCode::from_u16(status).unwrap(),
        serde_json::from_str(body).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn the_core_routes_answer_on_loopback_behind_the_service_token() {
    let started = start_core(settings(Some(&common::seal_seed()), true))
        .await
        .expect("the core starts");
    let addr = started.listening.expect("the core listens");
    assert!(addr.ip().is_loopback());
    let server = tokio::spawn(started.embedded.companion.expect("a companion to serve"));

    assert_eq!(get(addr, "/healthz", None).await.0, StatusCode::OK);
    assert_eq!(get(addr, "/readyz", None).await.0, StatusCode::OK);
    let path = "/v1/seal-keys/verifying-key";
    assert_eq!(get(addr, path, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        get(addr, path, Some("wrong")).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (status, body) = get(addr, path, Some(common::CORE_TOKEN)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        body["signing_key_id"]
            .as_str()
            .unwrap()
            .starts_with("seal-sign:")
    );
    assert!(started.embedded.seal_keys.is_some());
    server.abort();
}

#[tokio::test]
async fn without_a_bind_address_nothing_listens_and_seal_keys_still_work_in_process() {
    let started = start_core(settings(Some(&common::seal_seed()), false))
        .await
        .expect("the core starts");
    assert!(started.listening.is_none());
    assert!(started.embedded.companion.is_none());
    assert!(started.embedded.seal_keys.is_some());
}

#[tokio::test]
async fn without_a_seal_signing_key_the_api_gets_no_source() {
    let started = start_core(settings(None, false))
        .await
        .expect("the core starts");
    assert!(started.embedded.seal_keys.is_none());
}

#[tokio::test]
async fn a_bad_seal_signing_key_stops_the_start() {
    assert!(
        start_core(settings(Some("not a seed"), false))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn the_api_built_on_the_core_in_process_answers_its_probes() {
    let started = start_core(settings(Some(&common::seal_seed()), false))
        .await
        .expect("the core starts");
    // A lazy pool that never connects: the probes touch no tenant data.
    let url = "postgres://nobody@127.0.0.1:1/none".to_owned().into();
    let db = Database::connect_lazy(connect_options(&url).unwrap(), PoolSettings::default());
    let state = AppState::new(false, Arc::new(ReadyFlag::new(true)), db)
        .with_seal_keys(started.embedded.seal_keys.expect("a seal key source"));
    let api = app::build(state);
    for path in ["/healthz", "/readyz"] {
        let res = api
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK, "{path}");
    }
    // The core's routes are not the API's: the public listener does not serve them.
    let res = api
        .oneshot(
            Request::get("/v1/seal-keys/verifying-key")
                .header(
                    header::AUTHORIZATION,
                    format!("Bearer {}", common::CORE_TOKEN),
                )
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let _ = res.into_body().collect().await;
}

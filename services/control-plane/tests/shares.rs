//! Secret sharing by link (owner decision 2026-12-06): pasted values, saved secrets through the gateway, opening
//! by link, revoking, roles and the internal route the gateway reads a share from.

mod common;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use axum::http::StatusCode;
use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD};
use common::people::World;
use ls_control_plane::auth::ServiceToken;
use ls_control_plane::db::sql;
use ls_control_plane::share_rewrap::{RewrapError, RewrapFuture, ShareRewrap};
use secrecy::SecretString;
use serde_json::{Value, json};
use uuid::Uuid;

// Test-only token value.
const TOKEN: &str = "test-only-gateway-service-token-0123456789";

/// Stands in for the gateway: records what it was asked and answers with a sealed-key-shaped blob.
#[derive(Default)]
struct FakeGateway {
    down: AtomicBool,
    asked: Mutex<Vec<(Uuid, Uuid)>>,
}

fn hpke_blob() -> Vec<u8> {
    let mut b = vec![0x4c, 0x53, 1, 4];
    b.resize(1188, 0x5a);
    b
}

impl ShareRewrap for FakeGateway {
    fn rewrap(&self, org_id: Uuid, share_id: Uuid) -> RewrapFuture<'_> {
        Box::pin(async move {
            self.asked.lock().unwrap().push((org_id, share_id));
            if self.down.load(Ordering::SeqCst) {
                return Err(RewrapError::Unavailable);
            }
            Ok(hpke_blob())
        })
    }
}

struct Setup {
    w: World,
    gw: Arc<FakeGateway>,
    org: Uuid,
    other: Uuid,
    project: Uuid,
    env: Uuid,
    prod: Uuid,
    secret: Uuid,
    prod_secret: Uuid,
}

async fn new_org(w: &World, name: &str) -> Uuid {
    let r = w
        .anonymous()
        .post("/v1/orgs", json!({ "name": name }))
        .await;
    r.expect(StatusCode::CREATED).body["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap()
}

async fn setup(name: &str) -> Setup {
    let gw = Arc::new(FakeGateway::default());
    let source: Arc<dyn ShareRewrap> = gw.clone();
    let w = World::start_with(|s| {
        s.with_share_rewrap(source)
            .with_service_token(ServiceToken::new(SecretString::from(TOKEN)))
    })
    .await;
    let org = new_org(&w, name).await;
    let other = new_org(&w, &format!("{name}-other")).await;
    let mut c = w.pg.admin().await;
    let project: Uuid =
        sql::query_scalar("INSERT INTO projects (org_id, name) VALUES ($1, 'p') RETURNING id")
            .bind(org)
            .fetch_one(&mut c)
            .await
            .unwrap();
    let mut env_of = async |n: &str, prod: bool| -> Uuid {
        sql::query_scalar(
            "INSERT INTO environments (org_id, project_id, name, production) VALUES ($1, $2, $3, $4) RETURNING id",
        )
        .bind(org)
        .bind(project)
        .bind(n)
        .bind(prod)
        .fetch_one(&mut c)
        .await
        .unwrap()
    };
    let env = env_of("development", false).await;
    let prod = env_of("production", true).await;
    let mut secret_in = async |env: Uuid| -> Uuid {
        let id: Uuid = sql::query_scalar(
            "INSERT INTO secrets (org_id, project_id, environment_id, name) VALUES ($1, $2, $3, 'API_KEY') RETURNING id",
        )
        .bind(org)
        .bind(project)
        .bind(env)
        .fetch_one(&mut c)
        .await
        .unwrap();
        for v in [1, 2] {
            sql::query(
                "INSERT INTO secret_versions (org_id, secret_id, version, ciphertext, wrapped_dek, key_id) \
                 VALUES ($1, $2, $3, $4, $5, 'gateway:v1')",
            )
            .bind(org)
            .bind(id)
            .bind(v)
            .bind(vec![v as u8; 60])
            .bind(vec![9u8; 80])
            .execute(&mut c)
            .await
            .unwrap();
        }
        id
    };
    let secret = secret_in(env).await;
    let prod_secret = secret_in(prod).await;
    Setup {
        w,
        gw,
        org,
        other,
        project,
        env,
        prod,
        secret,
        prod_secret,
    }
}

/// A link: the lookup the page sends, and the public key the API stores.
fn link(seed: u8) -> (String, String) {
    (
        URL_SAFE_NO_PAD.encode([seed; 32]),
        B64.encode([seed.wrapping_add(1); 1216]),
    )
}

fn pasted(seed: u8, max_views: i32) -> Value {
    let (lookup, public) = link(seed);
    let mut ct = vec![0x4c, 0x53, 1, 1];
    ct.resize(60, 0x11);
    json!({
        "label": "Staging DB for the contractor",
        "expires_in_seconds": 86400,
        "max_views": max_views,
        "lookup": lookup,
        "link_public_key": public,
        "pasted": {
            "bind_id": Uuid::now_v7(),
            "ciphertext": B64.encode(ct),
            "wrapped_dek": B64.encode(hpke_blob()),
        },
    })
}

fn saved(seed: u8, s: &Setup, env: Uuid, secret: Uuid, confirm: bool) -> Value {
    let (lookup, public) = link(seed);
    json!({
        "label": "API key for the agency",
        "expires_in_seconds": 3600,
        "max_views": 2,
        "lookup": lookup,
        "link_public_key": public,
        "secret": {
            "project_id": s.project,
            "environment_id": env,
            "secret_id": secret,
            "confirm_production": confirm,
        },
    })
}

async fn open(w: &World, seed: u8) -> common::people::Reply {
    w.anonymous()
        .post("/v1/shares/open", json!({ "lookup": link(seed).0 }))
        .await
}

#[tokio::test]
async fn a_pasted_value_opens_until_its_views_run_out_and_is_recorded() {
    let s = setup("share-pasted").await;
    let made =
        s.w.anonymous()
            .dev(s.org)
            .post("/v1/shares", pasted(1, 1))
            .await;
    let made = made.expect(StatusCode::CREATED).body;
    assert_eq!(made["kind"], "value");
    assert_eq!(made["state"], "active");
    assert_eq!(made["views"], 0);
    // Neither the link, its lookup nor any blob is ever listed.
    let text = made.to_string();
    assert!(!text.contains(&link(1).0) && !text.contains("ciphertext"));

    let opened = open(&s.w, 1).await.expect(StatusCode::OK).body;
    assert_eq!(opened["org_id"], s.org.to_string());
    assert_eq!(opened["version"], 1);
    assert_eq!(opened["views_left"], 0);
    assert_eq!(opened["wrapped_dek"], B64.encode(hpke_blob()));
    // Used up: the same 404 as a link that never existed.
    open(&s.w, 1).await.expect(StatusCode::NOT_FOUND);
    open(&s.w, 99).await.expect(StatusCode::NOT_FOUND);

    let list = s.w.anonymous().dev(s.org).get("/v1/shares").await;
    let list = list.expect(StatusCode::OK).body;
    assert_eq!(list["items"][0]["state"], "used");
    assert_eq!(list["items"][0]["views"], 1);
    // Another org sees none of it.
    let theirs = s.w.anonymous().dev(s.other).get("/v1/shares").await;
    assert_eq!(theirs.expect(StatusCode::OK).body["items"], json!([]));

    let kinds: Vec<String> = s.w.ledger(s.org).await.into_iter().map(|e| e.0).collect();
    assert!(kinds.ends_with(&["share.created".to_owned(), "share.opened".to_owned()]));
    // The gateway is never asked for a pasted value.
    assert!(s.gw.asked.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_saved_secret_is_shared_at_its_current_version_once_the_gateway_sealed_its_key() {
    let s = setup("share-saved").await;
    let made =
        s.w.anonymous()
            .dev(s.org)
            .post("/v1/shares", saved(2, &s, s.env, s.secret, false))
            .await;
    let made = made.expect(StatusCode::CREATED).body;
    assert_eq!(made["kind"], "secret");
    assert_eq!(made["secret_name"], "API_KEY");
    assert_eq!(made["version"], 2);
    let id: Uuid = made["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(*s.gw.asked.lock().unwrap(), [(s.org, id)]);

    let opened = open(&s.w, 2).await.expect(StatusCode::OK).body;
    assert_eq!(opened["bind_id"], s.secret.to_string());
    assert_eq!(opened["version"], 2);
    // The stored ciphertext of v2, as it is.
    assert_eq!(opened["ciphertext"], B64.encode(vec![2u8; 60]));
    assert_eq!(opened["views_left"], 1);

    // Revoked: the link opens nothing from now on.
    let del =
        s.w.anonymous()
            .dev(s.org)
            .delete(&format!("/v1/shares/{id}"))
            .await;
    del.expect(StatusCode::NO_CONTENT);
    open(&s.w, 2).await.expect(StatusCode::NOT_FOUND);
    // Another org cannot revoke it (and learns nothing).
    let theirs =
        s.w.anonymous()
            .dev(s.other)
            .delete(&format!("/v1/shares/{id}"))
            .await;
    theirs.expect(StatusCode::NOT_FOUND);
    let kinds: Vec<String> = s.w.ledger(s.org).await.into_iter().map(|e| e.0).collect();
    assert!(kinds.ends_with(&[
        "share.created".to_owned(),
        "share.opened".to_owned(),
        "share.revoked".to_owned()
    ]));
}

#[tokio::test]
async fn production_needs_a_confirmation_and_a_gateway_failure_shares_nothing() {
    let s = setup("share-prod").await;
    let call = || s.w.anonymous().dev(s.org);
    let r = call()
        .post("/v1/shares", saved(3, &s, s.prod, s.prod_secret, false))
        .await;
    r.expect(StatusCode::BAD_REQUEST);
    assert_eq!(s.w.count("secret_shares", s.org, "true").await, 0);

    s.gw.down.store(true, Ordering::SeqCst);
    let r = call()
        .post("/v1/shares", saved(3, &s, s.prod, s.prod_secret, true))
        .await;
    r.expect(StatusCode::SERVICE_UNAVAILABLE);
    // The pending share is revoked, so it never opens.
    assert_eq!(
        s.w.count("secret_shares", s.org, "revoked_at IS NOT NULL")
            .await,
        1
    );
    open(&s.w, 3).await.expect(StatusCode::NOT_FOUND);

    s.gw.down.store(false, Ordering::SeqCst);
    let r = call()
        .post("/v1/shares", saved(4, &s, s.prod, s.prod_secret, true))
        .await;
    r.expect(StatusCode::CREATED);
    open(&s.w, 4).await.expect(StatusCode::OK);
}

#[tokio::test]
async fn only_those_who_manage_the_project_share_a_saved_secret_and_members_see_their_own() {
    let s = setup("share-roles").await;
    let owner = s.w.person("share-owner").await;
    let member = s.w.person("share-member").await;
    s.w.plant(s.org, owner.id, "owner").await;
    s.w.plant(s.org, member.id, "member").await;

    let r =
        s.w.as_("share-member")
            .org(s.org)
            .post("/v1/shares", saved(5, &s, s.env, s.secret, false))
            .await;
    let r = r.expect(StatusCode::FORBIDDEN);
    assert_eq!(r.body["type"], "urn:locksmith:problem:policy-denied");

    // A pasted value: any member.
    s.w.as_("share-member")
        .org(s.org)
        .post("/v1/shares", pasted(6, 5))
        .await
        .expect(StatusCode::CREATED);
    s.w.as_("share-owner")
        .org(s.org)
        .post("/v1/shares", saved(7, &s, s.env, s.secret, false))
        .await
        .expect(StatusCode::CREATED);

    let mine = s.w.as_("share-member").org(s.org).get("/v1/shares").await;
    let mine = mine.expect(StatusCode::OK).body;
    assert_eq!(mine["items"].as_array().unwrap().len(), 1);
    assert_eq!(mine["items"][0]["created_by"], member.id.to_string());
    let all = s.w.as_("share-owner").org(s.org).get("/v1/shares").await;
    assert_eq!(
        all.expect(StatusCode::OK).body["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    // A member cannot revoke the owner's share.
    let owners = all_ids(&s, "share-owner").await;
    let theirs = owners.iter().find(|(_, by)| *by == owner.id).unwrap().0;
    s.w.as_("share-member")
        .org(s.org)
        .delete(&format!("/v1/shares/{theirs}"))
        .await
        .expect(StatusCode::NOT_FOUND);
}

async fn all_ids(s: &Setup, who: &str) -> Vec<(Uuid, Uuid)> {
    let r = s.w.as_(who).org(s.org).get("/v1/shares").await;
    r.expect(StatusCode::OK).body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["id"].as_str().unwrap().parse().unwrap(),
                i["created_by"].as_str().unwrap().parse().unwrap(),
            )
        })
        .collect()
}

#[tokio::test]
async fn the_gateway_reads_only_a_pending_share_of_its_org() {
    let s = setup("share-internal").await;
    let (_, public) = link(8);
    let mut c = s.w.pg.admin().await;
    let pending: Uuid = sql::query_scalar(
        "INSERT INTO secret_shares (org_id, lookup_hash, label, project_id, environment_id, secret_id, bind_id, \
             version, link_public_key, ciphertext, max_views, expires_at) \
         VALUES ($1, $2, 'x', $3, $4, $5, $5, 2, $6, $7, 1, now() + interval '1 hour') RETURNING id",
    )
    .bind(s.org)
    .bind(vec![8u8; 32])
    .bind(s.project)
    .bind(s.env)
    .bind(s.secret)
    .bind(B64.decode(&public).unwrap())
    .bind(vec![2u8; 60])
    .fetch_one(&mut c)
    .await
    .unwrap();
    let uri = format!("/internal/v1/shares/{pending}");
    let as_gateway = |org: Uuid| {
        s.w.anonymous()
            .header("authorization", &format!("Bearer {TOKEN}"))
            .header("x-locksmith-org", &org.to_string())
    };
    let t = as_gateway(s.org)
        .get(&uri)
        .await
        .expect(StatusCode::OK)
        .body;
    assert_eq!(t["secret_id"], s.secret.to_string());
    assert_eq!(t["version"], 2);
    assert_eq!(t["link_public_key"], public);
    // Another org, no token, or a share that already has its key: nothing.
    as_gateway(s.other)
        .get(&uri)
        .await
        .expect(StatusCode::NOT_FOUND);
    s.w.anonymous()
        .get(&uri)
        .await
        .expect(StatusCode::UNAUTHORIZED);
    sql::query("UPDATE secret_shares SET wrapped_dek = $2 WHERE id = $1")
        .bind(pending)
        .bind(hpke_blob())
        .execute(&mut c)
        .await
        .unwrap();
    as_gateway(s.org)
        .get(&uri)
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn without_a_gateway_a_saved_secret_cannot_be_shared_but_a_pasted_value_can() {
    let w = World::start().await;
    let org = new_org(&w, "share-no-gw").await;
    let body = json!({
        "label": "x",
        "expires_in_seconds": 3600,
        "max_views": 1,
        "lookup": link(9).0,
        "link_public_key": link(9).1,
        "secret": { "project_id": Uuid::nil(), "environment_id": Uuid::nil(), "secret_id": Uuid::nil() },
    });
    let r = w.anonymous().dev(org).post("/v1/shares", body).await;
    r.expect(StatusCode::SERVICE_UNAVAILABLE);
    w.anonymous()
        .dev(org)
        .post("/v1/shares", pasted(10, 1))
        .await
        .expect(StatusCode::CREATED);
}

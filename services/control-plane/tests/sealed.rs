//! Browser-sealed secret writes (t7): the environment seal key and sealed versions.

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use axum::http::StatusCode;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use common::people::World;
use ls_control_plane::db::sql;
use ls_control_plane::seal_keys::{ProvisionedSealKey, SealKeyError, SealKeyFuture, SealKeySource};
use serde_json::{Value, json};
use uuid::Uuid;

const SIGNING_KEY: &str = "seal-sign:0102030405060708";

/// Stands in for the core: counts the keys it made and can be switched off.
#[derive(Default)]
struct FakeCore {
    made: AtomicUsize,
    down: AtomicBool,
    asked: std::sync::Mutex<Vec<(Uuid, Uuid)>>,
}

impl SealKeySource for FakeCore {
    fn provision(&self, org_id: Uuid, environment_id: Uuid) -> SealKeyFuture<'_> {
        Box::pin(async move {
            if self.down.load(Ordering::SeqCst) {
                return Err(SealKeyError::Unavailable);
            }
            self.made.fetch_add(1, Ordering::SeqCst);
            self.asked.lock().unwrap().push((org_id, environment_id));
            Ok(ProvisionedSealKey {
                key_id: Uuid::now_v7(),
                public_key: vec![7; 1216],
                wrapped_private_key: vec![8; 80],
                wrap_key_id: "gateway:v1".to_owned(),
                signature: vec![9; 64 + 3309],
                signing_key_id: SIGNING_KEY.to_owned(),
            })
        })
    }
}

struct Setup {
    w: World,
    core: Arc<FakeCore>,
    org: Uuid,
    other: Uuid,
    env_id: Uuid,
    secret: Uuid,
    /// `/v1/projects/{project}/environments/{environment}`.
    env: String,
}

impl Setup {
    fn sealed(&self) -> String {
        format!("{}/secrets/{}/sealed-versions", self.env, self.secret)
    }

    async fn key(&self) -> Value {
        let r = self.w.anonymous().dev(self.org);
        r.get(&format!("{}/seal-key", self.env))
            .await
            .expect(StatusCode::OK)
            .body
    }

    async fn post(&self, body: Value) -> common::people::Reply {
        let call = self.w.anonymous().dev(self.org);
        call.post(&self.sealed(), body).await
    }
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
    let core = Arc::new(FakeCore::default());
    let source: Arc<dyn SealKeySource> = core.clone();
    let w = World::start_with(|s| s.with_seal_keys(source)).await;
    let org = new_org(&w, name).await;
    let other = new_org(&w, &format!("{name}-other")).await;
    let mut c = w.pg.admin().await;
    let project: Uuid =
        sql::query_scalar("INSERT INTO projects (org_id, name) VALUES ($1, 'p') RETURNING id")
            .bind(org)
            .fetch_one(&mut c)
            .await
            .unwrap();
    let env_id: Uuid = sql::query_scalar(
        "INSERT INTO environments (org_id, project_id, name) VALUES ($1, $2, 'e') RETURNING id",
    )
    .bind(org)
    .bind(project)
    .fetch_one(&mut c)
    .await
    .unwrap();
    let secret: Uuid = sql::query_scalar(
        "INSERT INTO secrets (org_id, project_id, environment_id, name) \
         VALUES ($1, $2, $3, 'API_KEY') RETURNING id",
    )
    .bind(org)
    .bind(project)
    .bind(env_id)
    .fetch_one(&mut c)
    .await
    .unwrap();
    Setup {
        w,
        core,
        org,
        other,
        env_id,
        secret,
        env: format!("/v1/projects/{project}/environments/{env_id}"),
    }
}

/// An A0-7 blob of `len` bytes: magic, format 1, the algorithm and a key id.
fn blob(alg: u8, key: &str, len: usize) -> String {
    let mut b = vec![0x4c, 0x53, 1, alg];
    b.extend_from_slice(key.parse::<Uuid>().unwrap().as_bytes());
    b.resize(len, 0xab);
    B64.encode(b)
}

/// A body sealed to `key` for `version`. The payload's own key id is a data key's.
fn sealed(key: &str, version: u32) -> Value {
    json!({
        "version": version,
        "key_id": key,
        "ciphertext": blob(1, "0198c0de-0000-7000-8000-00000000d0d0", 72),
        "wrapped_dek": blob(4, key, 1188),
    })
}

fn with(mut body: Value, field: &str, value: Value) -> Value {
    body[field] = value;
    body
}

#[tokio::test]
async fn a_seal_key_is_made_once_per_environment_and_returned_without_the_private_half() {
    let s = setup("seal-key").await;
    let k = s.key().await;
    let mut fields: Vec<_> = k.as_object().unwrap().keys().cloned().collect();
    fields.sort();
    assert_eq!(
        fields,
        [
            "environment_id",
            "key_id",
            "org_id",
            "public_key",
            "signature",
            "signing_key_id"
        ]
    );
    assert_eq!(k["org_id"], s.org.to_string());
    assert_eq!(k["environment_id"], s.env_id.to_string());
    assert_eq!(k["signing_key_id"], SIGNING_KEY);
    assert_eq!(k["public_key"], B64.encode([7u8; 1216]));
    assert_eq!(k["signature"], B64.encode([9u8; 64 + 3309]));

    assert_eq!(s.key().await, k);
    assert_eq!(s.core.made.load(Ordering::SeqCst), 1);
    assert_eq!(*s.core.asked.lock().unwrap(), [(s.org, s.env_id)]);

    let uri = format!("{}/seal-key", s.env);
    let other = s.w.anonymous().dev(s.other).get(&uri).await;
    other.expect(StatusCode::NOT_FOUND);
    let nobody = s.w.anonymous().get(&uri).await;
    nobody.expect(StatusCode::UNAUTHORIZED);
    assert_eq!(s.core.made.load(Ordering::SeqCst), 1);
}

/// An environment whose active key predates X-Wing (an X25519 key, Ed25519-only signature) gets a
/// new X-Wing key on its next read; the old key is retired, not deleted, so versions sealed to it
/// still open at the gateway, and a write still naming it is told to re-seal.
#[tokio::test]
async fn an_x25519_seal_key_is_replaced_on_next_read() {
    let s = setup("seal-rotate").await;
    let old = s.key().await;
    let old_id: Uuid = old["key_id"].as_str().unwrap().parse().unwrap();
    s.w.exec(
        "UPDATE environment_seal_keys SET public_key = decode(repeat('07', 32), 'hex'), \
         signature = decode(repeat('09', 64), 'hex') WHERE id = $1",
        &[old_id],
    )
    .await;

    let new = s.key().await;
    assert_ne!(new["key_id"], old["key_id"]);
    assert_eq!(new["public_key"], B64.encode([7u8; 1216]));
    assert_eq!(s.core.made.load(Ordering::SeqCst), 2);
    assert_eq!(
        s.w.count("environment_seal_keys", s.org, "status = 'active'")
            .await,
        1
    );
    assert_eq!(
        s.w.count("environment_seal_keys", s.org, "status = 'retired'")
            .await,
        1
    );
    // Stable from now on: the X-Wing key is not replaced again.
    assert_eq!(s.key().await, new);
    assert_eq!(s.core.made.load(Ordering::SeqCst), 2);

    // A client still holding the old key id is told the key changed.
    let r = s
        .post(json!({
            "version": 1,
            "key_id": old_id.to_string(),
            "ciphertext": blob(1, &Uuid::now_v7().to_string(), 64),
            "wrapped_dek": blob(4, &old_id.to_string(), 1188),
        }))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
}

#[tokio::test]
async fn no_key_service_is_a_503_and_stores_nothing() {
    let s = setup("seal-down").await;
    s.core.down.store(true, Ordering::SeqCst);
    let uri = format!("{}/seal-key", s.env);
    let r = s.w.anonymous().dev(s.org).get(&uri).await;
    let r = r.expect(StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(r.body["detail"], "the key service is unavailable");
    assert_eq!(s.w.count("environment_seal_keys", s.org, "true").await, 0);

    // A build with no core configured answers the same.
    let bare = World::start().await;
    let org = new_org(&bare, "seal-unconfigured").await;
    let created = bare.anonymous().dev(org);
    let project = created
        .post("/v1/projects", json!({ "name": "p" }))
        .await
        .expect(StatusCode::CREATED)
        .body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let envs = bare.anonymous().dev(org);
    let envs = envs
        .get(&format!("/v1/projects/{project}/environments"))
        .await
        .expect(StatusCode::OK);
    let env = envs.body["items"][0]["id"].as_str().unwrap();
    let r = bare.anonymous().dev(org);
    r.get(&format!(
        "/v1/projects/{project}/environments/{env}/seal-key"
    ))
    .await
    .expect(StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn consecutive_versions_sealed_to_the_active_key_are_stored_and_listed() {
    let s = setup("sealed-versions").await;
    let k = s.key().await;
    let key = k["key_id"].as_str().unwrap();

    let r = s.post(sealed(key, 1)).await.expect(StatusCode::CREATED);
    assert_eq!(
        r.headers["location"],
        format!("{}/secrets/{}/versions", s.env, s.secret)
    );
    assert_eq!(r.body["secret_id"], s.secret.to_string());
    assert_eq!(r.body["version"], 1);
    assert_eq!(r.body["key_id"], format!("seal:{key}"));
    let mut fields: Vec<_> = r.body.as_object().unwrap().keys().cloned().collect();
    fields.sort();
    assert_eq!(fields, ["created_at", "key_id", "secret_id", "version"]);

    // The same version again, or one that skips ahead, is not the next one.
    for version in [1, 3] {
        let r = s.post(sealed(key, version)).await;
        r.expect(StatusCode::CONFLICT);
    }
    s.post(sealed(key, 2)).await.expect(StatusCode::CREATED);

    let list = s.w.anonymous().dev(s.org);
    let list = list
        .get(&format!("{}/secrets/{}/versions", s.env, s.secret))
        .await
        .expect(StatusCode::OK);
    let versions: Vec<_> = list.body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| {
            (
                v["version"].as_u64().unwrap(),
                v["key_id"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    assert_eq!(
        versions,
        [(1, format!("seal:{key}")), (2, format!("seal:{key}"))]
    );

    // Another org cannot write to it.
    let other = s.w.anonymous().dev(s.other);
    other
        .post(&s.sealed(), sealed(key, 3))
        .await
        .expect(StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_known_service_gets_its_binding_and_only_a_catalog_binding_is_replaced() {
    let s = setup("sealed-catalog").await;
    let k = s.key().await;
    let key = k["key_id"].as_str().unwrap();
    let bindings = async || {
        let call = s.w.anonymous().dev(s.org);
        let r = call
            .get("/v1/gateway-bindings")
            .await
            .expect(StatusCode::OK);
        r.body["items"].as_array().unwrap().clone()
    };

    let unknown = with(sealed(key, 1), "service", json!("nope"));
    s.post(unknown).await.expect(StatusCode::BAD_REQUEST);
    assert!(bindings().await.is_empty());

    let github = with(sealed(key, 1), "service", json!("github"));
    s.post(github).await.expect(StatusCode::CREATED);
    let made = bindings().await;
    assert_eq!(made.len(), 1);
    assert_eq!(made[0]["kind"], "http");
    assert_eq!(made[0]["source"], "catalog");
    assert_eq!(
        made[0]["name"],
        format!("github-{}", &s.secret.to_string()[..6])
    );
    assert_eq!(
        made[0]["spec"],
        json!({
            "secret_id": s.secret.to_string(),
            "origin": "https://api.github.com",
            "header": "Authorization",
            "template": "Bearer {secret}",
        })
    );

    // The same service again changes nothing; another service replaces the catalog binding.
    s.post(with(sealed(key, 2), "service", json!("github")))
        .await
        .expect(StatusCode::CREATED);
    assert_eq!(bindings().await, made);
    s.post(with(sealed(key, 3), "service", json!("gitlab")))
        .await
        .expect(StatusCode::CREATED);
    let replaced = bindings().await;
    assert_eq!(replaced.len(), 1);
    assert_eq!(replaced[0]["id"], made[0]["id"]);
    assert_eq!(replaced[0]["spec"]["origin"], "https://gitlab.com");
    assert_eq!(replaced[0]["spec"]["header"], "PRIVATE-TOKEN");

    // A person's edit makes it theirs: a later detected service leaves it alone.
    let id = replaced[0]["id"].as_str().unwrap();
    let mine = json!({
        "name": "mine",
        "spec": {
            "secret_id": s.secret.to_string(),
            "origin": "https://git.example.com",
            "header": "PRIVATE-TOKEN",
            "template": "{secret}",
        },
    });
    let edit = s.w.anonymous().dev(s.org);
    edit.put(&format!("/v1/gateway-bindings/{id}"), mine)
        .await
        .expect(StatusCode::OK);
    s.post(with(sealed(key, 4), "service", json!("github")))
        .await
        .expect(StatusCode::CREATED);
    let kept = bindings().await;
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0]["source"], "manual");
    assert_eq!(kept[0]["spec"]["origin"], "https://git.example.com");

    let kinds: Vec<_> = s.w.ledger(s.org).await.into_iter().map(|e| e.0).collect();
    let bound: Vec<_> = kinds.iter().filter(|k| k.starts_with("binding.")).collect();
    assert_eq!(
        bound,
        ["binding.created", "binding.updated", "binding.updated"]
    );
}

#[tokio::test]
async fn each_saved_version_is_in_the_ledger_with_ids_and_the_version_only() {
    let s = setup("sealed-ledger").await;
    let k = s.key().await;
    let key = k["key_id"].as_str().unwrap();
    s.post(sealed(key, 1)).await.expect(StatusCode::CREATED);
    s.post(sealed(key, 2)).await.expect(StatusCode::CREATED);
    // A refused write records nothing.
    s.post(sealed(key, 2)).await.expect(StatusCode::CONFLICT);

    let saved: Vec<_> =
        s.w.ledger(s.org)
            .await
            .into_iter()
            .filter(|e| e.0 == "secret.version_created")
            .collect();
    assert_eq!(saved.len(), 2);
    for (n, (_, actor, target, attrs)) in saved.iter().enumerate() {
        assert_eq!(actor, "service:dev_auth");
        assert_eq!(
            target.as_deref(),
            Some(format!("secret:{}", s.secret).as_str())
        );
        let attrs: Value = serde_json::from_str(attrs).unwrap();
        assert_eq!(attrs, json!({ "version": { "int": n + 1 } }));
    }
    let text = format!("{saved:?}");
    assert!(!text.contains(key));
}

#[tokio::test]
async fn a_plaintext_value_malformed_blobs_and_another_key_are_refused() {
    let s = setup("sealed-refused").await;
    let k = s.key().await;
    let key = k["key_id"].as_str().unwrap();
    let stranger = "0198c0de-0000-7000-8000-00000000beef";
    let good = sealed(key, 1);

    let bad = [
        // A value in a field the route does not have.
        with(good.clone(), "value", json!("hunter2")),
        json!({ "value": "hunter2" }),
        // Plaintext where a sealed payload goes.
        with(
            good.clone(),
            "ciphertext",
            json!(B64.encode("hunter2 is not sealed at all, not even a little bit........")),
        ),
        with(good.clone(), "ciphertext", json!("not base64")),
        // A payload shorter than a header, nonce and tag.
        with(good.clone(), "ciphertext", json!(blob(1, key, 47))),
        // A data key that is not an X-Wing HPKE wrap, or not 1188 bytes.
        with(good.clone(), "wrapped_dek", json!(blob(1, key, 1188))),
        with(good.clone(), "wrapped_dek", json!(blob(4, key, 100))),
        // Sealed to an X25519 key (alg_id 3), the pre-X-Wing format.
        with(good.clone(), "wrapped_dek", json!(blob(3, key, 100))),
        // Sealed to another key than the one named.
        with(good.clone(), "wrapped_dek", json!(blob(4, stranger, 1188))),
        with(good.clone(), "version", json!(0)),
        with(good.clone(), "version", json!("1")),
    ];
    for body in bad {
        let shown = body.to_string();
        let r = s.post(body).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{shown}: {}", r.body);
        assert!(!r.body.to_string().contains("hunter2"), "{}", r.body);
    }

    // Well formed, but sealed to a key that is not this environment's: re-seal.
    s.post(sealed(stranger, 1))
        .await
        .expect(StatusCode::CONFLICT);
    // A secret that does not exist.
    let missing = format!(
        "{}/secrets/00000000-0000-4000-8000-000000000000/sealed-versions",
        s.env
    );
    let call = s.w.anonymous().dev(s.org);
    call.post(&missing, good)
        .await
        .expect(StatusCode::NOT_FOUND);
    assert_eq!(s.w.count("secret_versions", s.org, "true").await, 0);
}

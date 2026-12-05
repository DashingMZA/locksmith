//! Grants for people and groups, and restricted secrets (PK-1 to PK-7): a key given to a member
//! adds to their role and reaches every agent they connected; a restricted secret is reached only
//! by those who manage the project and those granted it; only they give and change grants.

mod common;

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::http::StatusCode;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use common::people::World;
use ls_control_plane::agent_token::AgentTokenSigner;
use ls_control_plane::app::{AgentOAuth, AppState};
use ls_control_plane::auth::OrgRole;
use ls_control_plane::db::sql;
use ls_control_plane::project_access::{
    AccessFuture, Caller, ProjectAccessSource, ProjectRole, ProjectScope,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx_postgres::PgConnection;
use uuid::Uuid;
use zeroize::Zeroizing;

const CONSOLE: &str = "https://console.example.test";
const REDIRECT: &str = "http://localhost:53682/callback";

/// Project roles from `project_members` rows given to a person directly, as the paid build reads
/// them (without groups); owners and admins are admins everywhere.
struct RowAccess;

impl ProjectAccessSource for RowAccess {
    fn scope<'a>(
        &'a self,
        c: &'a mut PgConnection,
        caller: Caller,
    ) -> AccessFuture<'a, ProjectScope> {
        Box::pin(async move {
            if caller.user.is_none()
                || matches!(
                    caller.org_role,
                    None | Some(OrgRole::Owner | OrgRole::Admin)
                )
            {
                return Ok(ProjectScope {
                    everywhere: Some(ProjectRole::Admin),
                    projects: BTreeMap::new(),
                });
            }
            let rows: Vec<(Uuid, String)> =
                sql::query_as("SELECT project_id, role FROM project_members WHERE user_id = $1")
                    .bind(caller.user)
                    .fetch_all(c)
                    .await?;
            let projects = rows
                .into_iter()
                .map(|(p, r)| {
                    let role = match r.as_str() {
                        "admin" => ProjectRole::Admin,
                        "developer" => ProjectRole::Developer,
                        _ => ProjectRole::Viewer,
                    };
                    (p, role)
                })
                .collect();
            Ok(ProjectScope {
                everywhere: None,
                projects,
            })
        })
    }
}

fn configure(s: AppState) -> AppState {
    let signer = AgentTokenSigner::from_seed(Zeroizing::new([0x5c; 32])).unwrap();
    s.with_agent_signer(signer)
        .with_agent_oauth(AgentOAuth::new(CONSOLE, None))
}

fn id(v: &Value) -> Uuid {
    v["id"].as_str().unwrap().parse().unwrap()
}

fn sorted(mut ids: Vec<Uuid>) -> Vec<Uuid> {
    ids.sort();
    ids
}

/// A workspace olga owns with bob as a member, one project with its default environments, and
/// two development secrets and one production secret.
struct Team {
    w: World,
    org: Uuid,
    bob: Uuid,
    project: Uuid,
    dev_env: Uuid,
    prod_env: Uuid,
    api_key: Uuid,
    db_url: Uuid,
    prod_key: Uuid,
}

impl Team {
    async fn new(paid: bool) -> Self {
        let w = World::start_with(|s| {
            let s = configure(s);
            if paid {
                s.with_project_access(Arc::new(RowAccess))
            } else {
                s
            }
        })
        .await;
        w.person("olga").await;
        let bob = w.person("bob").await.id;
        let r = w
            .as_("olga")
            .post("/v1/orgs", json!({ "name": "grants" }))
            .await
            .expect(StatusCode::CREATED);
        let org = id(&r.body);
        w.plant(org, bob, "member").await;
        let project = id(&w
            .as_("olga")
            .org(org)
            .post("/v1/projects", json!({ "name": "payments" }))
            .await
            .expect(StatusCode::CREATED)
            .body);
        let envs = w
            .as_("olga")
            .org(org)
            .get(&format!("/v1/projects/{project}/environments"))
            .await
            .expect(StatusCode::OK)
            .body;
        let envs = envs["items"].as_array().unwrap();
        let env = |production: bool, name: &str| -> Uuid {
            id(envs
                .iter()
                .find(|e| e["production"] == production && e["name"] == name)
                .unwrap())
        };
        let dev_env = env(false, "development");
        let prod_env = env(true, "production");
        let mut t = Self {
            w,
            org,
            bob,
            project,
            dev_env,
            prod_env,
            api_key: Uuid::nil(),
            db_url: Uuid::nil(),
            prod_key: Uuid::nil(),
        };
        t.api_key = id(&t
            .secret("olga", dev_env, "API_KEY")
            .await
            .expect(StatusCode::CREATED)
            .body);
        t.db_url = id(&t
            .secret("olga", dev_env, "DB_URL")
            .await
            .expect(StatusCode::CREATED)
            .body);
        t.prod_key = id(&t
            .secret("olga", prod_env, "PROD_KEY")
            .await
            .expect(StatusCode::CREATED)
            .body);
        t
    }

    fn secret_uri(&self, env: Uuid, secret: Uuid) -> String {
        format!(
            "/v1/projects/{}/environments/{env}/secrets/{secret}",
            self.project
        )
    }

    async fn secret(&self, who: &str, env: Uuid, name: &str) -> common::people::Reply {
        self.w
            .as_(who)
            .org(self.org)
            .post(
                &format!("/v1/projects/{}/environments/{env}/secrets", self.project),
                json!({ "name": name }),
            )
            .await
    }

    /// Rename a secret: a write that needs no seal key.
    async fn rename(
        &self,
        who: &str,
        env: Uuid,
        secret: Uuid,
        name: &str,
    ) -> common::people::Reply {
        self.w
            .as_(who)
            .org(self.org)
            .patch(&self.secret_uri(env, secret), json!({ "name": name }))
            .await
    }

    async fn restrict(
        &self,
        who: &str,
        env: Uuid,
        secret: Uuid,
        on: bool,
    ) -> common::people::Reply {
        self.w
            .as_(who)
            .org(self.org)
            .put(
                &format!("{}/restricted", self.secret_uri(env, secret)),
                json!({ "restricted": on }),
            )
            .await
    }

    async fn give(&self, who: &str, body: Value) -> common::people::Reply {
        self.w
            .as_(who)
            .org(self.org)
            .post("/v1/access-grants", body)
            .await
    }

    /// Connect an MCP client as `who` (sign in + Allow) and return its agent.
    async fn connect(&self, who: &str) -> Uuid {
        let r = self
            .w
            .anonymous()
            .post(
                "/v1/oauth/register",
                json!({ "client_name": "Claude Code", "redirect_uris": [REDIRECT] }),
            )
            .await
            .expect(StatusCode::CREATED);
        let client_id = r.body["client_id"].as_str().unwrap().to_owned();
        let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let r = self
            .w
            .as_(who)
            .org(self.org)
            .post(
                "/v1/oauth/authorize",
                json!({
                    "client_id": client_id, "redirect_uri": REDIRECT,
                    "code_challenge": challenge, "code_challenge_method": "S256",
                }),
            )
            .await
            .expect(StatusCode::OK);
        id(&r.body["agent"])
    }

    /// The secrets an agent holds grants for, brought up to date with its person first.
    async fn grants(&self, agent: Uuid) -> Vec<Uuid> {
        let r = self
            .w
            .as_("olga")
            .org(self.org)
            .get(&format!("/v1/agents/{agent}/grants"))
            .await
            .expect(StatusCode::OK);
        sorted(
            r.body["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|g| g["secret_id"].as_str().unwrap().parse().unwrap())
                .collect(),
        )
    }

    async fn names(&self, who: &str, env: Uuid) -> common::people::Reply {
        self.w
            .as_(who)
            .org(self.org)
            .get(&format!(
                "/v1/projects/{}/environments/{env}/secrets",
                self.project
            ))
            .await
    }
}

fn item_ids(body: &Value) -> Vec<Uuid> {
    sorted(body["items"].as_array().unwrap().iter().map(id).collect())
}

#[tokio::test]
async fn a_restricted_secret_is_reached_only_by_managers_and_grant_holders() {
    let t = Team::new(false).await;
    let agent = t.connect("bob").await;
    assert_eq!(t.grants(agent).await, sorted(vec![t.api_key, t.db_url]));

    // A member cannot restrict; the owner can. Bob still sees the name, with the flag.
    let r = t
        .restrict("bob", t.dev_env, t.api_key, true)
        .await
        .expect(StatusCode::FORBIDDEN);
    assert_eq!(r.body["type"], "urn:locksmith:problem:policy-denied");
    t.restrict("olga", t.dev_env, t.api_key, true)
        .await
        .expect(StatusCode::OK);
    let names = t.names("bob", t.dev_env).await.expect(StatusCode::OK);
    assert_eq!(item_ids(&names.body), sorted(vec![t.api_key, t.db_url]));
    let restricted: Vec<bool> = names.body["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| id(s) == t.api_key)
        .map(|s| s["restricted"].as_bool().unwrap())
        .collect();
    assert_eq!(restricted, [true]);

    // Bob's agent loses it, and bob cannot write it or give it to a service agent.
    assert_eq!(t.grants(agent).await, [t.db_url]);
    let r = t
        .rename("bob", t.dev_env, t.api_key, "API_KEY_2")
        .await
        .expect(StatusCode::FORBIDDEN);
    assert!(r.body["detail"].as_str().unwrap().contains("restricted"));

    // A member cannot give a key to a person.
    let grant = json!({
        "user_id": t.bob, "project_id": t.project, "environment_id": t.dev_env,
        "secret_id": t.api_key,
    });
    t.give("bob", grant.clone())
        .await
        .expect(StatusCode::FORBIDDEN);

    // The owner gives bob the key to use: his agent has it again; writing still needs "change".
    let given = t
        .give("olga", grant.clone())
        .await
        .expect(StatusCode::CREATED);
    assert_eq!(given.body["can_write"], false);
    assert_eq!(given.body["active"], true);
    assert_eq!(t.grants(agent).await, sorted(vec![t.api_key, t.db_url]));
    t.rename("bob", t.dev_env, t.api_key, "API_KEY_2")
        .await
        .expect(StatusCode::FORBIDDEN);
    let grant_id = id(&given.body);
    t.w.as_("olga")
        .org(t.org)
        .patch(
            &format!("/v1/access-grants/{grant_id}"),
            json!({ "can_write": true }),
        )
        .await
        .expect(StatusCode::OK);
    t.rename("bob", t.dev_env, t.api_key, "API_KEY_2")
        .await
        .expect(StatusCode::OK);

    // Bob sees his own grant, without managing it; he can drop it himself.
    let mine =
        t.w.as_("bob")
            .org(t.org)
            .get("/v1/access-grants")
            .await
            .expect(StatusCode::OK);
    assert_eq!(item_ids(&mine.body), [grant_id]);
    assert_eq!(mine.body["items"][0]["can_manage"], false);
    t.w.as_("bob")
        .org(t.org)
        .patch(
            &format!("/v1/access-grants/{grant_id}"),
            json!({ "expires_at": null }),
        )
        .await
        .expect(StatusCode::FORBIDDEN);
    t.w.as_("bob")
        .org(t.org)
        .delete(&format!("/v1/access-grants/{grant_id}"))
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(t.grants(agent).await, [t.db_url]);

    // Opened again: the project's developers reach it as before.
    t.restrict("olga", t.dev_env, t.api_key, false)
        .await
        .expect(StatusCode::OK);
    assert_eq!(t.grants(agent).await, sorted(vec![t.api_key, t.db_url]));

    let kinds: Vec<String> = t.w.ledger(t.org).await.into_iter().map(|e| e.0).collect();
    for k in [
        "restriction.changed",
        "access_grant.given",
        "access_grant.changed",
        "access_grant.removed",
    ] {
        assert!(kinds.iter().any(|x| x == k), "{k} in {kinds:?}");
    }
}

#[tokio::test]
async fn a_restricted_environment_needs_a_grant_and_a_production_key_can_be_given() {
    let t = Team::new(false).await;
    let agent = t.connect("bob").await;
    t.w.as_("olga")
        .org(t.org)
        .put(
            &format!(
                "/v1/projects/{}/environments/{}/restricted",
                t.project, t.dev_env
            ),
            json!({ "restricted": true }),
        )
        .await
        .expect(StatusCode::OK);
    assert!(t.grants(agent).await.is_empty());
    let r = t
        .secret("bob", t.dev_env, "NEW")
        .await
        .expect(StatusCode::FORBIDDEN);
    assert_eq!(r.body["type"], "urn:locksmith:problem:policy-denied");

    // A key in production, given to bob by the owner: his agent uses it (GP-2 holds: only managers give it).
    t.give(
        "olga",
        json!({
            "user_id": t.bob, "project_id": t.project, "environment_id": t.prod_env,
            "secret_id": t.prod_key, "reason": "on call",
        }),
    )
    .await
    .expect(StatusCode::CREATED);
    assert_eq!(t.grants(agent).await, [t.prod_key]);

    // A whole environment, with change: bob adds secrets there, and new ones reach his agent.
    t.give(
        "olga",
        json!({
            "user_id": t.bob, "project_id": t.project, "environment_id": t.dev_env,
            "can_write": true,
        }),
    )
    .await
    .expect(StatusCode::CREATED);
    let new_key = id(&t
        .secret("bob", t.dev_env, "NEW")
        .await
        .expect(StatusCode::CREATED)
        .body);
    assert_eq!(
        t.grants(agent).await,
        sorted(vec![t.api_key, t.db_url, t.prod_key, new_key])
    );

    // An expired grant gives nothing.
    t.w.exec(
        "UPDATE access_grants SET expires_at = now() - interval '1 minute' \
         WHERE org_id = $1 AND user_id = $2",
        &[t.org, t.bob],
    )
    .await;
    assert!(t.grants(agent).await.is_empty());
    let all =
        t.w.as_("olga")
            .org(t.org)
            .get("/v1/access-grants")
            .await
            .expect(StatusCode::OK);
    let items = all.body["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert!(
        items
            .iter()
            .all(|g| g["active"] == false && g["can_manage"] == true)
    );
}

#[tokio::test]
async fn a_member_outside_the_project_sees_and_uses_only_what_was_given() {
    let t = Team::new(true).await;
    let agent = t.connect("bob").await;
    // Bob has no role on the project: nothing is visible and his agent holds nothing.
    let projects =
        t.w.as_("bob")
            .org(t.org)
            .get("/v1/projects")
            .await
            .expect(StatusCode::OK);
    assert!(projects.body["items"].as_array().unwrap().is_empty());
    t.names("bob", t.dev_env)
        .await
        .expect(StatusCode::NOT_FOUND);
    assert!(t.grants(agent).await.is_empty());

    // One key given: the project, that environment and that key are visible, nothing else.
    t.give(
        "olga",
        json!({
            "user_id": t.bob, "project_id": t.project, "environment_id": t.dev_env,
            "secret_id": t.api_key,
        }),
    )
    .await
    .expect(StatusCode::CREATED);
    let projects =
        t.w.as_("bob")
            .org(t.org)
            .get("/v1/projects")
            .await
            .expect(StatusCode::OK);
    assert_eq!(item_ids(&projects.body), [t.project]);
    let envs =
        t.w.as_("bob")
            .org(t.org)
            .get(&format!("/v1/projects/{}/environments", t.project))
            .await
            .expect(StatusCode::OK);
    assert_eq!(item_ids(&envs.body), [t.dev_env]);
    let names = t.names("bob", t.dev_env).await.expect(StatusCode::OK);
    assert_eq!(item_ids(&names.body), [t.api_key]);
    t.w.as_("bob")
        .org(t.org)
        .get(&t.secret_uri(t.dev_env, t.db_url))
        .await
        .expect(StatusCode::NOT_FOUND);
    t.w.as_("bob")
        .org(t.org)
        .get(&t.secret_uri(t.dev_env, t.api_key))
        .await
        .expect(StatusCode::OK);
    t.names("bob", t.prod_env)
        .await
        .expect(StatusCode::NOT_FOUND);
    assert_eq!(t.grants(agent).await, [t.api_key]);

    // Use only: no writes, no new secrets.
    t.rename("bob", t.dev_env, t.api_key, "X")
        .await
        .expect(StatusCode::FORBIDDEN);
    t.secret("bob", t.dev_env, "MINE")
        .await
        .expect(StatusCode::FORBIDDEN);
}

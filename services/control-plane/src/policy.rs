//! Default policies inside grants (owner decisions GP-1 to GP-7, 2026-12-05; design
//! `locksmith-roadmap/docs/design/groups-and-grant-policies.md`).
//!
//! A policy is a built-in rule with a stable key. Every policy ships on; a workspace owner can
//! turn one off for the workspace (`policy_settings`). The answers here are the one place the API
//! decides them, for people, their agents and service agents alike:
//!
//! * `protect_production`: people and their agents do not use or write secrets in
//!   production-tagged environments. The workspace's owners and admins and the project's admins
//!   are exempt; anyone else needs production access on the project (`production_access`), given
//!   by one of them, to them or to one of their groups. A person's access applies to all of that
//!   person's agents.
//! * `service_grants_expire`: a grant to a service agent that names no expiry expires after six
//!   months.
//!
//! Locked rules are not policies and cannot be turned off: agents never receive values, an agent
//! never reaches more than its person, and nothing here ever blocks unlock or export.

use std::collections::BTreeMap;
use std::sync::Arc;

use ls_audit::{Actor, Code};
use serde::{Deserialize, Serialize};
use sqlx_postgres::PgConnection;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::audit;
use crate::auth::OrgRole;
use crate::db::sql;
use crate::problem::{ApiError, Kind};
use crate::project_access::{Access, Caller, ProjectAccessSource, ProjectRole, ProjectScope};

/// Who the ledger names for a grant the policies added or removed.
pub const POLICY_ACTOR: Actor = Actor::Service(Code::new("policy"));

/// How long a service agent's grant lasts when it names no expiry (GP-7).
pub const SERVICE_GRANT_LIFETIME: &str = "6 months";

/// A built-in policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PolicyKey {
    ProtectProduction,
    ServiceGrantsExpire,
}

impl PolicyKey {
    pub const ALL: [PolicyKey; 2] = [PolicyKey::ProtectProduction, PolicyKey::ServiceGrantsExpire];

    pub fn as_str(self) -> &'static str {
        match self {
            PolicyKey::ProtectProduction => "protect_production",
            PolicyKey::ServiceGrantsExpire => "service_grants_expire",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.as_str() == s)
    }

    /// The key as a ledger code.
    pub fn code(self) -> Code {
        match self {
            PolicyKey::ProtectProduction => Code::new("protect_production"),
            PolicyKey::ServiceGrantsExpire => Code::new("service_grants_expire"),
        }
    }
}

/// Whether the bound workspace has `key` on: its own choice, else the built-in default (on).
pub async fn enabled(c: &mut PgConnection, key: PolicyKey) -> Result<bool, ApiError> {
    let set: Option<bool> =
        sql::query_scalar("SELECT enabled FROM policy_settings WHERE policy_key = $1")
            .bind(key.as_str())
            .fetch_optional(c)
            .await?;
    Ok(set.unwrap_or(true))
}

/// The bound workspace's state of every policy, in [`PolicyKey::ALL`] order.
pub async fn all(c: &mut PgConnection) -> Result<Vec<(PolicyKey, bool)>, ApiError> {
    let rows: Vec<(String, bool)> =
        sql::query_as("SELECT policy_key, enabled FROM policy_settings")
            .fetch_all(c)
            .await?;
    let set: BTreeMap<String, bool> = rows.into_iter().collect();
    Ok(PolicyKey::ALL
        .into_iter()
        .map(|k| (k, set.get(k.as_str()).copied().unwrap_or(true)))
        .collect())
}

/// Who manages production on a project and is exempt from `protect_production` (GP-1, GP-2): a
/// workspace owner or admin, the owner of a personal workspace, the project's admin by a role
/// given on that project (directly or through a group), and the dev org header (no person). A
/// role every member holds on every project (the open build's) does not count: there,
/// production is the workspace owners' and admins'.
pub fn manages_production(caller: &Caller, scope: &ProjectScope, project_id: Uuid) -> bool {
    if caller.user.is_none() {
        return true;
    }
    match caller.org_role {
        Some(OrgRole::Owner | OrgRole::Admin) => true,
        // A signed-in person with no role is in their own personal workspace (the binding
        // refuses any other org without a membership).
        None => true,
        Some(OrgRole::Member) => scope.projects.get(&project_id) == Some(&ProjectRole::Admin),
    }
}

/// Whether the caller may use and write production secrets of the project: they manage it,
/// the workspace turned `protect_production` off, or they hold unexpired production access on
/// the project, themselves or through one of their groups.
pub async fn reaches_production(
    c: &mut PgConnection,
    caller: &Caller,
    scope: &ProjectScope,
    project_id: Uuid,
) -> Result<bool, ApiError> {
    if manages_production(caller, scope, project_id) {
        return Ok(true);
    }
    if !enabled(c, PolicyKey::ProtectProduction).await? {
        return Ok(true);
    }
    let Some(user) = caller.user else {
        return Ok(true);
    };
    let given: bool = sql::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM production_access \
         WHERE project_id = $1 AND (expires_at IS NULL OR expires_at > now()) \
         AND (user_id = $2 OR group_id IN (SELECT group_id FROM group_members WHERE user_id = $2)))",
    )
    .bind(project_id)
    .bind(user)
    .fetch_one(c)
    .await?;
    Ok(given)
}

/// The refusal for a production write or grant (`403 policy-denied`).
pub fn production_protected() -> ApiError {
    ApiError::new(
        Kind::PolicyDenied,
        "This is a production environment. The workspace owner or the project's admin can give \
         you production access (policy protect_production).",
    )
}

/// The refusal for giving production access, or a production grant, without managing it.
pub fn production_managers_only() -> ApiError {
    ApiError::new(
        Kind::PolicyDenied,
        "Only the workspace owner or the project's admin gives production access (policy \
         protect_production).",
    )
}

/// Whether an environment of the project is tagged production. `false` for one that does not
/// exist (the route answers `404` for it on its own).
pub async fn is_production(
    c: &mut PgConnection,
    project_id: Uuid,
    environment_id: Uuid,
) -> Result<bool, ApiError> {
    let production: Option<bool> =
        sql::query_scalar("SELECT production FROM environments WHERE id = $1 AND project_id = $2")
            .bind(environment_id)
            .bind(project_id)
            .fetch_optional(c)
            .await?;
    Ok(production.unwrap_or(false))
}

/// The enabled secrets a caller may use themselves: those of the projects where their role reads
/// values (`developer` or `admin`; a viewer sees names only), less production secrets they do
/// not reach. A person's agent never gets more than this.
pub async fn usable_secrets(c: &mut PgConnection, access: &Access) -> Result<Vec<Uuid>, ApiError> {
    let scope = access.scope(c).await?;
    let caller = access.caller();
    let rows: Vec<(Uuid, Uuid, bool)> = sql::query_as(
        "SELECT s.id, s.project_id, e.production FROM secrets s \
         JOIN environments e ON e.org_id = s.org_id AND e.id = s.environment_id \
         WHERE s.disabled_at IS NULL ORDER BY s.id",
    )
    .fetch_all(&mut *c)
    .await?;
    let mut production: BTreeMap<Uuid, bool> = BTreeMap::new();
    let mut usable = Vec::with_capacity(rows.len());
    for (secret_id, project_id, in_production) in rows {
        if !scope
            .role_on(project_id)
            .is_some_and(|role| role >= ProjectRole::Developer)
        {
            continue;
        }
        if in_production {
            let reaches = match production.get(&project_id) {
                Some(r) => *r,
                None => {
                    let r = reaches_production(c, &caller, &scope, project_id).await?;
                    production.insert(project_id, r);
                    r
                }
            };
            if !reaches {
                continue;
            }
        }
        usable.push(secret_id);
    }
    Ok(usable)
}

/// The person behind an agent and whether the agent follows that person's access: `None` for a
/// service agent (enrolled, not connected by a person).
pub async fn agent_person(
    c: &mut PgConnection,
    agent_id: Uuid,
) -> Result<Option<(Uuid, bool)>, ApiError> {
    let row: Option<(Option<Uuid>, bool)> = sql::query_as(
        "SELECT coalesce(p.connected_by, (SELECT o.created_by FROM agent_oauth_codes o \
           WHERE o.agent_id = a.id ORDER BY o.created_at LIMIT 1)), \
         coalesce(p.follows_person, true) \
         FROM agents a LEFT JOIN agent_profiles p ON p.org_id = a.org_id AND p.agent_id = a.id \
         WHERE a.id = $1",
    )
    .bind(agent_id)
    .fetch_optional(c)
    .await?;
    Ok(row.and_then(|(person, follows)| person.map(|p| (p, follows))))
}

/// A person as a caller in the bound workspace: their membership role, or the owner of their
/// personal workspace. `None` when they are no longer in it.
pub async fn person_caller(
    c: &mut PgConnection,
    org_id: Uuid,
    user: Uuid,
) -> Result<Option<Caller>, ApiError> {
    let role: Option<String> = sql::query_scalar("SELECT role FROM memberships WHERE user_id = $1")
        .bind(user)
        .fetch_optional(&mut *c)
        .await?;
    if let Some(role) = role {
        return Ok(Some(Caller {
            org_id,
            user: Some(user),
            org_role: OrgRole::parse(&role),
        }));
    }
    let personal: bool = sql::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND personal_org_id = $2)",
    )
    .bind(user)
    .bind(org_id)
    .fetch_one(c)
    .await?;
    Ok(personal.then_some(Caller {
        org_id,
        user: Some(user),
        org_role: None,
    }))
}

/// Bring a person's agent's grants in line with what its person may use now (GP-2): grants the
/// person no longer reaches are revoked, and an agent that follows its person gets relay grants
/// for every secret it does not hold yet. Each change is a ledger event by the `policy` service.
/// A service agent is left alone. Runs in the caller's tenant transaction.
pub async fn sync_agent(
    c: &mut PgConnection,
    source: Arc<dyn ProjectAccessSource>,
    org_id: Uuid,
    agent_id: Uuid,
) -> Result<(), ApiError> {
    let Some((user, follows)) = agent_person(c, agent_id).await? else {
        return Ok(());
    };
    let reach = match person_caller(c, org_id, user).await? {
        Some(caller) => usable_secrets(c, &Access::for_caller(source, caller)).await?,
        None => Vec::new(),
    };
    let gone: Vec<Uuid> = sql::query_scalar(
        "DELETE FROM agent_grants WHERE agent_id = $1 AND NOT (secret_id = ANY($2)) RETURNING id",
    )
    .bind(agent_id)
    .bind(&reach)
    .fetch_all(&mut *c)
    .await?;
    for grant_id in gone {
        audit::append(
            c,
            org_id,
            &audit::grant_revoked(POLICY_ACTOR, grant_id, agent_id),
        )
        .await?;
    }
    if follows && !reach.is_empty() {
        let added: Vec<(Uuid, Uuid)> = sql::query_as(
            "INSERT INTO agent_grants (org_id, agent_id, secret_id, mode) \
             SELECT $1, $2, s, 'relay' FROM unnest($3::uuid[]) AS s \
             ON CONFLICT (org_id, agent_id, secret_id, mode) DO NOTHING \
             RETURNING id, secret_id",
        )
        .bind(org_id)
        .bind(agent_id)
        .bind(&reach)
        .fetch_all(&mut *c)
        .await?;
        for (grant_id, secret_id) in added {
            let event = audit::grant_created(
                POLICY_ACTOR,
                grant_id,
                agent_id,
                secret_id,
                crate::api::agents::GrantMode::Relay.audit_code(),
                None,
            );
            audit::append(c, org_id, &event).await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn caller(user: bool, role: Option<OrgRole>) -> Caller {
        Caller {
            org_id: Uuid::now_v7(),
            user: user.then(Uuid::now_v7),
            org_role: role,
        }
    }

    #[test]
    fn owners_admins_personal_owners_and_project_admins_manage_production() {
        let p = Uuid::now_v7();
        let none = ProjectScope::default();
        assert!(manages_production(&caller(false, None), &none, p));
        assert!(manages_production(
            &caller(true, Some(OrgRole::Owner)),
            &none,
            p
        ));
        assert!(manages_production(
            &caller(true, Some(OrgRole::Admin)),
            &none,
            p
        ));
        assert!(manages_production(&caller(true, None), &none, p));
        let member = caller(true, Some(OrgRole::Member));
        assert!(!manages_production(&member, &none, p));
        let project_admin = ProjectScope {
            everywhere: None,
            projects: [(p, ProjectRole::Admin)].into_iter().collect(),
        };
        assert!(manages_production(&member, &project_admin, p));
        assert!(!manages_production(&member, &project_admin, Uuid::now_v7()));
        // The open build's "admin of every project" is not a project admin role.
        let everyone_admin = ProjectScope {
            everywhere: Some(ProjectRole::Admin),
            projects: BTreeMap::new(),
        };
        assert!(!manages_production(&member, &everyone_admin, p));
        let developer = ProjectScope {
            everywhere: None,
            projects: [(p, ProjectRole::Developer)].into_iter().collect(),
        };
        assert!(!manages_production(&member, &developer, p));
    }

    #[test]
    fn keys_round_trip() {
        for k in PolicyKey::ALL {
            assert_eq!(PolicyKey::parse(k.as_str()), Some(k));
            assert_eq!(k.code().as_str(), k.as_str());
        }
        assert_eq!(PolicyKey::parse("nope"), None);
    }
}

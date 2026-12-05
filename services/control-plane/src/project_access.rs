//! Who may do what in a project: the seam between the open build and paid project roles.
//!
//! The project, environment and secret routes ask [`Access`] before they act. The open build has
//! one answer ([`OpenAccess`]): everyone in the workspace is an admin of every project. A paid
//! build installs its own [`ProjectAccessSource`] with
//! [`AppState::with_project_access`](crate::app::AppState::with_project_access); nothing in this
//! repository depends on it. A source decides roles only: unlock, export, read and write are
//! never gated by a plan.

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use sqlx_postgres::PgConnection;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::auth::{OrgBinding, OrgRole};
use crate::problem::ApiError;

/// A role on one project. `admin` manages the project, its environments and secrets;
/// `developer` adds and changes secrets; `viewer` sees names and history, never values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum ProjectRole {
    Viewer,
    Developer,
    Admin,
}

/// Who a request acts for. With the dev org header there is no person, and so no org role.
#[derive(Debug, Clone, Copy)]
pub struct Caller {
    pub org_id: Uuid,
    pub user: Option<Uuid>,
    pub org_role: Option<OrgRole>,
}

impl From<OrgBinding> for Caller {
    fn from(org: OrgBinding) -> Self {
        Self {
            org_id: org.org_id,
            user: org.user,
            org_role: org.role,
        }
    }
}

/// A caller's reach: one role on every project of the workspace, and roles on single projects.
/// The higher of the two counts.
#[derive(Debug, Clone, Default)]
pub struct ProjectScope {
    pub everywhere: Option<ProjectRole>,
    pub projects: BTreeMap<Uuid, ProjectRole>,
}

impl ProjectScope {
    /// The caller's role on one project, if they may open it.
    pub fn role_on(&self, project_id: Uuid) -> Option<ProjectRole> {
        self.everywhere.max(self.projects.get(&project_id).copied())
    }

    /// `404` when the caller may not open the project (the same answer as one that does not
    /// exist), `403` when they may open it with a role below `need`.
    pub fn require(&self, project_id: Uuid, need: ProjectRole) -> Result<ProjectRole, ApiError> {
        let role = self.role_on(project_id).ok_or_else(ApiError::not_found)?;
        if role < need {
            return Err(ApiError::forbidden());
        }
        Ok(role)
    }

    /// The projects the caller may open: `None` for all of them.
    pub fn visible(&self) -> Option<Vec<Uuid>> {
        match self.everywhere {
            Some(_) => None,
            None => Some(self.projects.keys().copied().collect()),
        }
    }
}

pub type AccessFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, ApiError>> + Send + 'a>>;

/// Where project roles come from. Both methods run in the request's tenant transaction.
pub trait ProjectAccessSource: Send + Sync {
    fn scope<'a>(
        &'a self,
        c: &'a mut PgConnection,
        caller: Caller,
    ) -> AccessFuture<'a, ProjectScope>;

    /// Runs right after a project is created, in the creating transaction (a paid source makes
    /// the creator the project's admin).
    fn created<'a>(
        &'a self,
        _c: &'a mut PgConnection,
        _caller: Caller,
        _project_id: Uuid,
    ) -> AccessFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }
}

/// The open build: every member is an admin of every project.
#[derive(Debug, Default)]
pub struct OpenAccess;

impl ProjectAccessSource for OpenAccess {
    fn scope<'a>(
        &'a self,
        _c: &'a mut PgConnection,
        _caller: Caller,
    ) -> AccessFuture<'a, ProjectScope> {
        Box::pin(async {
            Ok(ProjectScope {
                everywhere: Some(ProjectRole::Admin),
                projects: BTreeMap::new(),
            })
        })
    }
}

/// The installed source, bound to one request's caller.
#[derive(Clone)]
pub struct Access {
    source: Arc<dyn ProjectAccessSource>,
    caller: Caller,
}

impl Access {
    pub(crate) fn new(source: Arc<dyn ProjectAccessSource>, org: OrgBinding) -> Self {
        Self {
            source,
            caller: org.into(),
        }
    }

    /// The source bound to a caller that is not the request's (a person's agent, checked as its
    /// person).
    pub(crate) fn for_caller(source: Arc<dyn ProjectAccessSource>, caller: Caller) -> Self {
        Self { source, caller }
    }

    /// Who this access answers for.
    pub fn caller(&self) -> Caller {
        self.caller
    }

    pub async fn scope(&self, c: &mut PgConnection) -> Result<ProjectScope, ApiError> {
        self.source.scope(c, self.caller).await
    }

    /// See [`ProjectScope::require`].
    pub async fn require(
        &self,
        c: &mut PgConnection,
        project_id: Uuid,
        need: ProjectRole,
    ) -> Result<ProjectRole, ApiError> {
        self.scope(c).await?.require(project_id, need)
    }

    /// [`Self::require`] for an action on one environment: writing (`developer` and up) in a
    /// production-tagged environment also needs the caller to reach production
    /// ([`crate::policy::reaches_production`]), else `403 policy-denied`.
    pub async fn require_in(
        &self,
        c: &mut PgConnection,
        project_id: Uuid,
        environment_id: Uuid,
        need: ProjectRole,
    ) -> Result<ProjectRole, ApiError> {
        let scope = self.scope(c).await?;
        let role = scope.require(project_id, need)?;
        if need >= ProjectRole::Developer
            && crate::policy::is_production(c, project_id, environment_id).await?
            && !crate::policy::reaches_production(c, &self.caller, &scope, project_id).await?
        {
            return Err(crate::policy::production_protected());
        }
        Ok(role)
    }

    pub async fn created(&self, c: &mut PgConnection, project_id: Uuid) -> Result<(), ApiError> {
        self.source.created(c, self.caller, project_id).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scope(everywhere: Option<ProjectRole>, on: &[(Uuid, ProjectRole)]) -> ProjectScope {
        ProjectScope {
            everywhere,
            projects: on.iter().copied().collect(),
        }
    }

    #[test]
    fn the_higher_of_the_workspace_role_and_the_project_role_counts() {
        let p = Uuid::now_v7();
        let s = scope(Some(ProjectRole::Viewer), &[(p, ProjectRole::Developer)]);
        assert_eq!(s.role_on(p), Some(ProjectRole::Developer));
        assert_eq!(s.role_on(Uuid::now_v7()), Some(ProjectRole::Viewer));
        let s = scope(Some(ProjectRole::Admin), &[(p, ProjectRole::Viewer)]);
        assert_eq!(s.role_on(p), Some(ProjectRole::Admin));
    }

    #[test]
    fn a_project_out_of_reach_is_not_found_and_a_low_role_is_forbidden() {
        let p = Uuid::now_v7();
        let s = scope(None, &[(p, ProjectRole::Viewer)]);
        assert_eq!(
            s.require(p, ProjectRole::Viewer).ok(),
            Some(ProjectRole::Viewer)
        );
        let low = s.require(p, ProjectRole::Developer).unwrap_err();
        assert_eq!(low.kind, crate::problem::Kind::Forbidden);
        let out = s.require(Uuid::now_v7(), ProjectRole::Viewer).unwrap_err();
        assert_eq!(out.kind, crate::problem::Kind::NotFound);
    }

    #[test]
    fn visible_is_everything_with_a_workspace_role_and_else_the_listed_projects() {
        let p = Uuid::now_v7();
        assert_eq!(scope(Some(ProjectRole::Viewer), &[]).visible(), None);
        assert_eq!(
            scope(None, &[(p, ProjectRole::Admin)]).visible(),
            Some(vec![p])
        );
        assert_eq!(scope(None, &[]).visible(), Some(vec![]));
    }
}

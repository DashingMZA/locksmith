//! Projects: create, get, list, patch, delete, and the caller's own project roles.
//!
//! Each route asks the project access seam first ([`crate::project_access`]): reading needs
//! `viewer`, changing the project needs `admin`.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::Response;
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::default_environments;
use super::extract::{ApiJson, ApiPath, ApiQuery};
use super::responses::{CreateErrors, DeleteErrors, ListErrors, ReadErrors, WriteErrors};
use super::{
    Page, PageParams, Paged, Patch, all, common_cols, created, deleted_or_404, one, utc,
    validate_description, validate_name,
};
use crate::app::AppState;
use crate::auth::OrgBinding;
use crate::db::sql::{self, Row};
use crate::plans::{self, Counted};
use crate::problem::ApiError;
use crate::project_access::ProjectRole;

#[derive(Debug, Serialize, ToSchema)]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    #[serde(with = "time::serde::rfc3339")]
    #[schema(value_type = String, format = DateTime)]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    #[schema(value_type = String, format = DateTime)]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct NewProject {
    pub name: String,
    #[serde(default)]
    pub description: String,
}

pub(super) fn from_row(r: &sql::PgRow) -> sql::Result<Project> {
    Ok(Project {
        id: r.try_get("id")?,
        name: r.try_get("name")?,
        description: r.try_get("description")?,
        created_at: utc(r, "created_at")?,
        updated_at: utc(r, "updated_at")?,
    })
}

#[utoipa::path(
    post,
    path = "/v1/projects",
    operation_id = "create_project",
    tag = "projects",
    summary = "Create a project",
    request_body = NewProject,
    responses(
        (status = 201, description = "Created", body = Project, headers(("Location" = String, description = "URL of the new resource"))),
        CreateErrors,
    ),
    security(("dev_org" = []))
)]
pub async fn create(
    State(state): State<AppState>,
    org: OrgBinding,
    ApiJson(input): ApiJson<NewProject>,
) -> Result<Response, ApiError> {
    validate_name(&input.name)?;
    validate_description(&input.description)?;
    let access = state.access(org);
    let project = state
        .db()
        .with_org(org, move |c| {
            Box::pin(async move {
                plans::room(c, org.org_id, Counted::Projects).await?;
                let row = sql::query(concat!(
                    "INSERT INTO projects (org_id, name, description) VALUES ($1, $2, $3) RETURNING ",
                    common_cols!()
                ))
                .bind(org.org_id)
                .bind(input.name)
                .bind(input.description)
                .fetch_one(&mut *c)
                .await?;
                let project = from_row(&row)?;
                // Every project starts with the workspace's environments, in the same
                // transaction, so it can hold a secret at once. One insert each, in list order:
                // uuidv7 ids keep that order, which is the order the console shows them in.
                // Only as many as the plan allows in one project: the first ones of the list.
                let most = plans::read(c, org.org_id)
                    .await?
                    .limits
                    .environments_per_project
                    .map_or(usize::MAX, |n| usize::try_from(n).unwrap_or(usize::MAX));
                let defaults = default_environments::current(c).await?;
                for env in defaults.into_iter().take(most) {
                    sql::query(
                        "INSERT INTO environments (org_id, project_id, name, production) \
                         VALUES ($1, $2, $3, $4)",
                    )
                    .bind(org.org_id)
                    .bind(project.id)
                    .bind(env.name)
                    .bind(env.production)
                    .execute(&mut *c)
                    .await?;
                }
                access.created(c, project.id).await?;
                Ok::<_, ApiError>(project)
            })
        })
        .await?;
    Ok(created(format!("/v1/projects/{}", project.id), project))
}

#[utoipa::path(
    get,
    path = "/v1/projects/{project_id}",
    operation_id = "get_project",
    tag = "projects",
    summary = "Get a project",
    params(("project_id" = Uuid, Path, description = "Project id")),
    responses(
        (status = 200, description = "OK", body = Project),
        ReadErrors,
    ),
    security(("dev_org" = []))
)]
pub async fn get_one(
    State(state): State<AppState>,
    org: OrgBinding,
    ApiPath(project_id): ApiPath<Uuid>,
) -> Result<Json<Project>, ApiError> {
    let access = state.access(org);
    let row = state
        .db()
        .with_org(org, move |c| {
            Box::pin(async move {
                // A role on the project, or a grant in it (PK-2).
                access.require_open(c, project_id).await?;
                let row = sql::query(concat!(
                    "SELECT ",
                    common_cols!(),
                    " FROM projects WHERE id = $1"
                ))
                .bind(project_id)
                .fetch_optional(c)
                .await?;
                one(row, from_row)
            })
        })
        .await?;
    Ok(Json(row))
}

#[utoipa::path(
    get,
    path = "/v1/projects",
    operation_id = "list_projects",
    tag = "projects",
    summary = "List projects",
    params(PageParams),
    responses(
        (status = 200, description = "A page of projects", body = Paged<Project>),
        ListErrors,
    ),
    security(("dev_org" = []))
)]
pub async fn list(
    State(state): State<AppState>,
    org: OrgBinding,
    ApiQuery(params): ApiQuery<PageParams>,
) -> Result<Json<Paged<Project>>, ApiError> {
    let page: Page = params.resolve()?;
    let access = state.access(org);
    let rows = state
        .db()
        .with_org(org, move |c| {
            Box::pin(async move {
                // `None` is every project of the workspace; an empty list is none of them.
                // Projects reached through a grant are listed too (PK-2).
                let visible = access.reach(c).await?.visible();
                let rows = sql::query(concat!(
                    "SELECT ",
                    common_cols!(),
                    " FROM projects WHERE ($1::uuid IS NULL OR id > $1) \
                     AND ($3::uuid[] IS NULL OR id = ANY($3)) ORDER BY id LIMIT $2"
                ))
                .bind(page.after)
                .bind(page.fetch())
                .bind(visible)
                .fetch_all(c)
                .await?;
                all(&rows, from_row)
            })
        })
        .await?;
    Ok(Json(Paged::new(rows, page, |p| p.id)))
}

#[utoipa::path(
    patch,
    path = "/v1/projects/{project_id}",
    operation_id = "update_project",
    tag = "projects",
    summary = "Update a project",
    params(("project_id" = Uuid, Path, description = "Project id")),
    request_body = Patch,
    responses(
        (status = 200, description = "OK", body = Project),
        WriteErrors,
    ),
    security(("dev_org" = []))
)]
pub async fn patch(
    State(state): State<AppState>,
    org: OrgBinding,
    ApiPath(project_id): ApiPath<Uuid>,
    ApiJson(input): ApiJson<Patch>,
) -> Result<Json<Project>, ApiError> {
    input.validate()?;
    let access = state.access(org);
    let row = state
        .db()
        .with_org(org, move |c| {
            Box::pin(async move {
                access.require(c, project_id, ProjectRole::Admin).await?;
                let row = sql::query(concat!(
                    "UPDATE projects SET name = COALESCE($2, name), \
                     description = COALESCE($3, description), updated_at = now() \
                     WHERE id = $1 RETURNING ",
                    common_cols!()
                ))
                .bind(project_id)
                .bind(input.name)
                .bind(input.description)
                .fetch_optional(c)
                .await?;
                one(row, from_row)
            })
        })
        .await?;
    Ok(Json(row))
}

/// The project's empty environments go with it. One that still holds a secret makes it a `409`
/// (parents are RESTRICT-deleted), and the transaction keeps everything as it was.
#[utoipa::path(
    delete,
    path = "/v1/projects/{project_id}",
    operation_id = "delete_project",
    tag = "projects",
    summary = "Delete a project",
    params(("project_id" = Uuid, Path, description = "Project id")),
    responses(
        (status = 204, description = "Deleted"),
        DeleteErrors,
    ),
    security(("dev_org" = []))
)]
pub async fn delete(
    State(state): State<AppState>,
    org: OrgBinding,
    ApiPath(project_id): ApiPath<Uuid>,
) -> Result<StatusCode, ApiError> {
    let access = state.access(org);
    let status = state
        .db()
        .with_org(org, move |c| {
            Box::pin(async move {
                access.require(c, project_id, ProjectRole::Admin).await?;
                sql::query("DELETE FROM environments WHERE project_id = $1")
                    .bind(project_id)
                    .execute(&mut *c)
                    .await?;
                let n = sql::query("DELETE FROM projects WHERE id = $1")
                    .bind(project_id)
                    .execute(c)
                    .await?
                    .rows_affected();
                deleted_or_404(n)
            })
        })
        .await?;
    Ok(status)
}

/// One role on one project.
#[derive(Debug, Serialize, ToSchema)]
pub struct ProjectRoleOn {
    pub project_id: Uuid,
    pub role: ProjectRole,
}

/// The caller's own reach: `everywhere` is the role they hold on every project of the workspace
/// (null when they hold none), `projects` their roles on single projects. The higher of the two
/// counts. The open build answers `admin` everywhere for every member.
#[derive(Debug, Serialize, ToSchema)]
pub struct ProjectRoles {
    #[schema(required = true)]
    pub everywhere: Option<ProjectRole>,
    pub projects: Vec<ProjectRoleOn>,
}

/// So the console shows only what the caller may do.
#[utoipa::path(
    get,
    path = "/v1/orgs/current/project-roles",
    operation_id = "get_project_roles",
    tag = "projects",
    summary = "The caller's project roles",
    responses(
        (status = 200, description = "OK", body = ProjectRoles),
        ReadErrors,
    ),
    security(("dev_org" = []))
)]
pub async fn roles(
    State(state): State<AppState>,
    org: OrgBinding,
) -> Result<Json<ProjectRoles>, ApiError> {
    let access = state.access(org);
    let scope = state
        .db()
        .with_org(org, move |c| Box::pin(async move { access.scope(c).await }))
        .await?;
    Ok(Json(ProjectRoles {
        everywhere: scope.everywhere,
        projects: scope
            .projects
            .into_iter()
            .map(|(project_id, role)| ProjectRoleOn { project_id, role })
            .collect(),
    }))
}

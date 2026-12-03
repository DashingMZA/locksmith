import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { pathId, resolvePage } from "../platform/paging.js";
import { ProjectsService } from "./projects.service.js";
import {
  type Environment,
  EnvironmentPatch,
  NewDefaultEnvironments,
  NewEnvironment,
  NewProject,
  Patch as PatchBody,
  type Project,
  type ProjectRoles,
} from "./projects.schemas.js";
import { ProjectAccess } from "../tenant/project-access.js";

/**
 * Rust `api/projects.rs` and `api/environments.rs`. Check order matches axum's extractors: org binding (401), path ids
 * (404), query (400), body (400), then the handler's own validation and queries.
 */
@Controller("v1/projects")
@UseGuards(OrgBindingGuard)
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly svc: ProjectsService) {}

  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Project> {
    const input = NewProject.parse(body);
    const project = await this.svc.createProject(input.name, input.description ?? "");
    res.setHeader("Location", `/v1/projects/${project.id}`);
    return project;
  }

  @Get()
  list(@Query() query: unknown) {
    return this.svc.listProjects(resolvePage(query));
  }

  @Get(":projectId")
  one(@Param("projectId") projectId: string): Promise<Project> {
    return this.svc.getProject(pathId(projectId));
  }

  @Patch(":projectId")
  async patch(@Param("projectId") projectId: string, @Body() body: unknown): Promise<Project> {
    const id = pathId(projectId);
    return this.svc.patchProject(id, PatchBody.parse(body));
  }

  @Delete(":projectId")
  @HttpCode(204)
  async remove(@Param("projectId") projectId: string): Promise<void> {
    await this.svc.deleteProject(pathId(projectId));
  }

  @Post(":projectId/environments")
  @HttpCode(201)
  async createEnvironment(
    @Param("projectId") projectId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Environment> {
    const pid = pathId(projectId);
    const input = NewEnvironment.parse(body);
    const env = await this.svc.createEnvironment(pid, input.name, input.description ?? "", input.production);
    res.setHeader("Location", `/v1/projects/${pid}/environments/${env.id}`);
    return env;
  }

  @Get(":projectId/environments")
  listEnvironments(@Param("projectId") projectId: string, @Query() query: unknown) {
    const pid = pathId(projectId);
    return this.svc.listEnvironments(pid, resolvePage(query));
  }

  @Get(":projectId/environments/:environmentId")
  oneEnvironment(@Param("projectId") projectId: string, @Param("environmentId") environmentId: string) {
    return this.svc.getEnvironment(pathId(projectId), pathId(environmentId));
  }

  @Patch(":projectId/environments/:environmentId")
  patchEnvironment(
    @Param("projectId") projectId: string,
    @Param("environmentId") environmentId: string,
    @Body() body: unknown,
  ) {
    const [pid, eid] = [pathId(projectId), pathId(environmentId)];
    return this.svc.patchEnvironment(pid, eid, EnvironmentPatch.parse(body));
  }

  @Delete(":projectId/environments/:environmentId")
  @HttpCode(204)
  async removeEnvironment(@Param("projectId") projectId: string, @Param("environmentId") environmentId: string) {
    await this.svc.deleteEnvironment(pathId(projectId), pathId(environmentId));
  }
}

/** The caller's own project roles, so the console shows only what they may do: a Nest-only route (NC-1). */
@Controller("v1/orgs/current/project-roles")
@UseGuards(OrgBindingGuard)
export class ProjectRolesController {
  constructor(@Inject(ProjectAccess) private readonly access: ProjectAccess) {}

  @Get()
  async mine(): Promise<ProjectRoles> {
    const s = await this.access.scope();
    return {
      everywhere: s.everywhere ?? null,
      projects: [...s.projects].map(([project_id, role]) => ({ project_id, role })),
    };
  }
}

/** The environments a new project starts with (Doppler's "Default Environments"): a Nest-only route (NC-1). */
@Controller("v1/orgs/current/default-environments")
@UseGuards(OrgBindingGuard)
export class DefaultEnvironmentsController {
  constructor(@Inject(ProjectsService) private readonly svc: ProjectsService) {}

  @Get()
  async list() {
    return { items: await this.svc.defaultEnvironments() };
  }

  @Put()
  async replace(@Body() body: unknown) {
    return { items: await this.svc.setDefaultEnvironments(NewDefaultEnvironments.parse(body).items) };
  }
}

import { Inject, Injectable } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { ProblemException } from "../platform/problem.js";
import { type MemberRole, TenantService, type Tx } from "./tenant.service.js";

/**
 * What a person may do in one project: `admin` manages the project, its environments and secrets; `developer`
 * adds and changes secrets; `viewer` sees names and history, never values.
 */
export type ProjectRole = "admin" | "developer" | "viewer";

const RANK: Record<ProjectRole, number> = { viewer: 1, developer: 2, admin: 3 };

/** The higher of two roles; `undefined` when neither is set. */
export function higher(a: ProjectRole | undefined, b: ProjectRole | undefined): ProjectRole | undefined {
  if (!a) return b;
  if (!b) return a;
  return RANK[a] >= RANK[b] ? a : b;
}

/** The person a request acts for. With the dev org header there is no person, and so no role. */
export interface Caller {
  orgId: string;
  userId: string | undefined;
  orgRole: MemberRole | undefined;
}

/** A person's reach: one role on every project of the workspace, and roles on single projects. The higher counts. */
export interface ProjectScope {
  everywhere: ProjectRole | undefined;
  projects: ReadonlyMap<string, ProjectRole>;
}

/**
 * Where project roles come from. The open build has one answer: everyone in the workspace is a project admin on
 * every project, as before project roles existed. A paid build (Team: groups and project roles) installs its own
 * source with `ProjectAccess.use` when its module starts. Both run in the request's tenant transaction.
 */
export interface ProjectAccessSource {
  scope(tx: Tx, caller: Caller): Promise<ProjectScope>;
  /** Runs in the creating request's transaction, right after a project is created. */
  created?(tx: Tx, caller: Caller, projectId: string): Promise<void>;
}

const OPEN_ACCESS: ProjectAccessSource = {
  scope: async () => ({ everywhere: "admin", projects: new Map() }),
};

const CLS_SCOPE = "access.scope";

/**
 * The seam the project, environment and secret routes ask before they act (open/paid seam, like `paid.ts`). A
 * project the caller may not open is a 404, the same answer as one that does not exist; one they may open with too
 * low a role is a 403 `forbidden`. Nothing is cached beyond the request.
 */
@Injectable()
export class ProjectAccess {
  private source: ProjectAccessSource = OPEN_ACCESS;

  constructor(
    @Inject(TenantService) private readonly tenant: TenantService,
    @Inject(ClsService) private readonly cls: ClsService,
  ) {}

  /** Installs a paid build's source. Unlock, export, read and write stay ungated by plan: a source decides roles. */
  use(source: ProjectAccessSource): void {
    this.source = source;
  }

  private caller(): Caller {
    return { orgId: this.tenant.orgId()!, userId: this.tenant.userId(), orgRole: this.tenant.role() };
  }

  /** The caller's reach in the bound workspace, read once per request. */
  async scope(): Promise<ProjectScope> {
    const cached = this.cls.get<ProjectScope | undefined>(CLS_SCOPE);
    if (cached) return cached;
    const scope = await this.source.scope(this.tenant.tx(), this.caller());
    this.cls.set(CLS_SCOPE, scope);
    return scope;
  }

  /** The caller's role on one project, if they may open it. */
  async roleOn(projectId: string): Promise<ProjectRole | undefined> {
    const s = await this.scope();
    return higher(s.everywhere, s.projects.get(projectId));
  }

  /** Refuses unless the caller holds `need` or more on the project: 404 when they may not open it, else 403. */
  async require(projectId: string, need: ProjectRole): Promise<ProjectRole> {
    const role = await this.roleOn(projectId);
    if (!role) throw new ProblemException("not-found");
    if (RANK[role] < RANK[need]) throw new ProblemException("forbidden");
    return role;
  }

  /** The projects the caller may open: `undefined` for all of them. */
  async visible(): Promise<string[] | undefined> {
    const s = await this.scope();
    return s.everywhere ? undefined : [...s.projects.keys()];
  }

  /** Tells the source a project was created (a paid source makes its creator the project's admin). */
  async created(projectId: string): Promise<void> {
    if (!this.source.created) return;
    await this.source.created(this.tenant.tx(), this.caller(), projectId);
    this.cls.set(CLS_SCOPE, undefined);
  }
}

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
import { DEV_AUTH } from "../auth/dev-auth.js";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { PersonGuard } from "../auth/person.guard.js";
import { resolvePage } from "../platform/paging.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService } from "../tenant/tenant.service.js";
import { NewOrg, NewOrgIcon, type Org, type OrgIcon } from "./orgs.schemas.js";
import { OrgsService } from "./orgs.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rust `api/orgs.rs`: dev-only create, and get of the bound org (by id, or as `current`). T6 adds, Nest-only: a
 * signed-in person creates a team org, and renames or deletes the org the request is bound to.
 */
@Controller("v1/orgs")
export class OrgsController {
  constructor(
    @Inject(OrgsService) private readonly orgs: OrgsService,
    @Inject(TenantService) private readonly tenant: TenantService,
    @Inject(DEV_AUTH) private readonly devAuth: boolean,
  ) {}

  /**
   * A signed-in person creates a team org and becomes its owner; `X-Locksmith-Org` plays no part. Without a token
   * it is the dev-only create, unchanged: as in Rust, the body is parsed first (400), then without dev auth there
   * is no way to name an org yet: 401 before any query.
   */
  @Post()
  @HttpCode(201)
  @UseGuards(PersonGuard)
  async create(@Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Org> {
    const input = NewOrg.parse(body);
    const me = this.tenant.userId();
    if (!me && !this.devAuth) throw new ProblemException("unauthenticated");
    const org = await this.orgs.create(input.name, me);
    res.setHeader("Location", `/v1/orgs/${org.id}`);
    return org;
  }

  /** The caller's orgs with their role in each. */
  @Get()
  @UseGuards(OrgBindingGuard)
  mine(@Query() query: unknown) {
    return this.orgs.mine(resolvePage(query));
  }

  @Get("current/members")
  @UseGuards(OrgBindingGuard)
  members(@Query() query: unknown) {
    return this.orgs.members(resolvePage(query));
  }

  @Get("current")
  @UseGuards(OrgBindingGuard)
  current(): Promise<Org> {
    return this.orgs.bound(this.tenant.orgId()!);
  }

  /** Only the bound org exists as far as a request can tell: another id, or a malformed one, is 404. */
  @Get(":orgId")
  @UseGuards(OrgBindingGuard)
  one(@Param("orgId") orgId: string): Promise<Org> {
    this.mustBeBound(orgId);
    return this.orgs.bound(this.tenant.orgId()!);
  }

  @Patch(":orgId")
  @UseGuards(OrgBindingGuard)
  rename(@Param("orgId") orgId: string, @Body() body: unknown): Promise<Org> {
    const input = NewOrg.parse(body);
    this.mustBeBound(orgId);
    return this.orgs.rename(input.name);
  }

  @Delete(":orgId")
  @HttpCode(204)
  @UseGuards(OrgBindingGuard)
  remove(@Param("orgId") orgId: string): Promise<void> {
    this.mustBeBound(orgId);
    return this.orgs.remove();
  }

  private mustBeBound(orgId: string): void {
    if (!UUID.test(orgId) || orgId.toLowerCase() !== this.tenant.orgId()) throw new ProblemException("not-found");
  }
}

/** The bound org's icon (its logo), shown in the console's workspace selector: Nest-only (NC-1). */
@Controller("v1/orgs/current/icon")
@UseGuards(OrgBindingGuard)
export class OrgIconController {
  constructor(@Inject(OrgsService) private readonly orgs: OrgsService) {}

  @Get()
  async get(): Promise<OrgIcon> {
    return { icon: await this.orgs.icon() };
  }

  @Put()
  async set(@Body() body: unknown): Promise<OrgIcon> {
    return { icon: await this.orgs.setIcon(NewOrgIcon.parse(body).icon) };
  }
}

import { type CanActivate, type ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { TenantService } from "../tenant/tenant.service.js";
import { UsersService } from "../users/users.service.js";
import { AuthGuard } from "./auth.guard.js";
import type { HumanIdentity } from "./human-auth.js";

/**
 * For a route that acts before any org is bound (`POST /v1/orgs`): a bearer token is verified and its person put
 * on the tenant context, with no org and so no tenant transaction; a bad token is the usual 401. A request with
 * no token passes untouched, and the handler decides what an anonymous caller may do.
 */
@Injectable()
export class PersonGuard implements CanActivate {
  constructor(
    @Inject(AuthGuard) private readonly auth: AuthGuard,
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(TenantService) private readonly tenant: TenantService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { identity?: HumanIdentity }>();
    if (req.headers.authorization === undefined) return true;
    await this.auth.canActivate(context);
    this.tenant.setUserId((await this.users.resolve(req.identity!)).userId);
    return true;
  }
}

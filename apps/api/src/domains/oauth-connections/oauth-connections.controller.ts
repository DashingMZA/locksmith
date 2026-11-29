import { Controller, Get, Inject, Req } from "@nestjs/common";
import type { Request } from "express";
import type { HumanIdentity } from "../../platform/auth/token-verifier.js";
import { ProblemException } from "../../platform/problem/problem.js";
import { UsersService } from "../../platform/session/users.service.js";
import { OauthConnectionsService } from "./oauth-connections.service.js";

type RequestWithIdentity = Request & { identity?: HumanIdentity };

/** Both routes need a verified human bearer token (the global AuthGuard) and answer metadata only. */
@Controller("v1/oauth")
export class OauthConnectionsController {
  constructor(
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(OauthConnectionsService) private readonly service: OauthConnectionsService,
  ) {}

  @Get("providers")
  async providers(@Req() req: RequestWithIdentity) {
    const user = await this.users.resolve(identity(req));
    return { items: await this.service.providers(user.orgId) };
  }

  @Get("connections")
  async connections(@Req() req: RequestWithIdentity) {
    const user = await this.users.resolve(identity(req));
    return { items: await this.service.connections(user.orgId, user.userId) };
  }
}

function identity(req: RequestWithIdentity): HumanIdentity {
  if (!req.identity) throw new ProblemException("unauthenticated");
  return req.identity;
}

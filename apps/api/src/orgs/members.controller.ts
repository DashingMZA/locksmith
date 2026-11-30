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
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { pathId, resolvePage } from "../platform/paging.js";
import { AcceptInvite, NewInvite, PatchMember } from "./members.schemas.js";
import { MembersService } from "./members.service.js";

/** T6 member management and invites: Nest-only routes (NC-1), in the org the request is bound to. */
@Controller("v1")
@UseGuards(OrgBindingGuard)
export class MembersController {
  constructor(@Inject(MembersService) private readonly members: MembersService) {}

  @Patch("orgs/current/members/:userId")
  setRole(@Param("userId") userId: string, @Body() body: unknown) {
    return this.members.setRole(pathId(userId), PatchMember.parse(body).role);
  }

  /** Removes a member; with the caller's own id it is "leave". */
  @Delete("orgs/current/members/:userId")
  @HttpCode(204)
  remove(@Param("userId") userId: string) {
    return this.members.remove(pathId(userId));
  }

  /** The one response that carries an invite token: never cached. */
  @Post("orgs/current/invites")
  @HttpCode(201)
  invite(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = NewInvite.parse(body);
    res.setHeader("Cache-Control", "no-store");
    return this.members.invite(input.email, input.role);
  }

  @Get("orgs/current/invites")
  invites(@Query() query: unknown) {
    return this.members.invites(resolvePage(query));
  }

  @Delete("orgs/current/invites/:inviteId")
  @HttpCode(204)
  revoke(@Param("inviteId") inviteId: string) {
    return this.members.revoke(pathId(inviteId));
  }

  @Post("invites/accept")
  @HttpCode(200)
  accept(@Body() body: unknown) {
    return this.members.accept(AcceptInvite.parse(body).token);
  }
}

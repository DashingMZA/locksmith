import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, UseGuards } from "@nestjs/common";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { pathId } from "../platform/paging.js";
import { NewAgentBlock, NewAgentPause } from "./sessions.schemas.js";
import { SessionsService } from "./sessions.service.js";

/** Live agent sessions and revoke (T8): Nest-only routes (NC-1). */
@Controller("v1/agent-sessions")
@UseGuards(OrgBindingGuard)
export class SessionsController {
  constructor(@Inject(SessionsService) private readonly svc: SessionsService) {}

  @Get()
  async list() {
    return { items: await this.svc.list() };
  }

  @Post("revoke-all")
  @HttpCode(200)
  async revokeAll() {
    return { revoked: await this.svc.revokeAll() };
  }

  @Post(":sessionId/revoke")
  @HttpCode(204)
  async revoke(@Param("sessionId") sessionId: string): Promise<void> {
    await this.svc.revoke(pathId(sessionId));
  }
}

/** The org-wide pause of every agent (T8): Nest-only. */
@Controller("v1/orgs/current/agent-pause")
@UseGuards(OrgBindingGuard)
export class AgentPauseController {
  constructor(@Inject(SessionsService) private readonly svc: SessionsService) {}

  @Get()
  async get() {
    return { paused: await this.svc.paused() };
  }

  @Put()
  async set(@Body() body: unknown) {
    return { paused: await this.svc.setPaused(NewAgentPause.parse(body).paused) };
  }
}

/** Blocking one agent for a while or until unblocked: Nest-only. */
@Controller("v1/agents/:agentId/block")
@UseGuards(OrgBindingGuard)
export class AgentBlockController {
  constructor(@Inject(SessionsService) private readonly svc: SessionsService) {}

  @Put()
  async block(@Param("agentId") agentId: string, @Body() body: unknown) {
    return this.svc.block(pathId(agentId), NewAgentBlock.parse(body).duration);
  }

  @Delete()
  async unblock(@Param("agentId") agentId: string) {
    return this.svc.unblock(pathId(agentId));
  }
}

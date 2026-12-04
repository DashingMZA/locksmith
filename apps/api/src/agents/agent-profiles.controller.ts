import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { AgentProfilesService } from "./agent-profiles.service.js";

/** What Locksmith knows about each agent: a Nest-only route (NC-1). */
@Controller("v1/agent-profiles")
@UseGuards(OrgBindingGuard)
export class AgentProfilesController {
  constructor(@Inject(AgentProfilesService) private readonly svc: AgentProfilesService) {}

  @Get()
  list() {
    return this.svc.list();
  }
}

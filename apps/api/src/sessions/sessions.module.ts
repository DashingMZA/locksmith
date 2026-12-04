import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { UsersModule } from "../users/users.module.js";
import { AgentBlockController, AgentPauseController, SessionsController } from "./sessions.controller.js";
import { SessionsService } from "./sessions.service.js";

@Module({
  imports: [AuthModule, UsersModule],
  providers: [SessionsService, OrgBindingGuard],
  controllers: [SessionsController, AgentPauseController, AgentBlockController],
})
export class SessionsModule {}

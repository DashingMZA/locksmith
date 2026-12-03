import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { UsersModule } from "../users/users.module.js";
import { DefaultEnvironmentsController, ProjectRolesController, ProjectsController } from "./projects.controller.js";
import { ProjectsService } from "./projects.service.js";

@Module({
  imports: [AuthModule, UsersModule],
  providers: [ProjectsService, OrgBindingGuard],
  controllers: [ProjectsController, DefaultEnvironmentsController, ProjectRolesController],
})
export class ProjectsModule {}

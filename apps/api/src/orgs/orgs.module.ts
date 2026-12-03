import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { PersonGuard } from "../auth/person.guard.js";
import { UsersModule } from "../users/users.module.js";
import { OrgIconController, OrgsController } from "./orgs.controller.js";
import { OrgsService } from "./orgs.service.js";

@Module({
  imports: [AuthModule, UsersModule],
  providers: [OrgsService, OrgBindingGuard, PersonGuard],
  controllers: [OrgIconController, OrgsController],
})
export class OrgsModule {}

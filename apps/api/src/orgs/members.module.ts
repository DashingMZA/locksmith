import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { UsersModule } from "../users/users.module.js";
import { MembersController } from "./members.controller.js";
import { MembersService } from "./members.service.js";

/** T6 member management and invites. Apart from `OrgsModule` because it needs the Rust core (invite tokens). */
@Module({
  imports: [AuthModule, UsersModule],
  providers: [MembersService, OrgBindingGuard],
  controllers: [MembersController],
})
export class MembersModule {}

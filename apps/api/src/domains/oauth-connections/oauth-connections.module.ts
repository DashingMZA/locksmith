import { Module } from "@nestjs/common";
import { SessionModule } from "../../platform/session/session.module.js";
import { OauthConnectionsController } from "./oauth-connections.controller.js";
import { OauthConnectionsService } from "./oauth-connections.service.js";

@Module({
  imports: [SessionModule],
  controllers: [OauthConnectionsController],
  providers: [OauthConnectionsService],
})
export class OauthConnectionsModule {}

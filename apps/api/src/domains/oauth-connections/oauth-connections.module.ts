import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../env.js";
import { SessionModule } from "../../platform/session/session.module.js";
import { CoreGrantAudit, GRANT_AUDIT } from "./grant-audit.js";
import { OauthConnectionsController } from "./oauth-connections.controller.js";
import { OauthConnectionsService } from "./oauth-connections.service.js";

@Module({
  imports: [SessionModule],
  controllers: [OauthConnectionsController],
  providers: [
    OauthConnectionsService,
    {
      provide: GRANT_AUDIT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const url = config.get("LOCKSMITH_CORE_URL", { infer: true });
        const token = config.get("LOCKSMITH_CORE_TOKEN", { infer: true });
        return url && token ? new CoreGrantAudit(url, token) : null;
      },
    },
  ],
})
export class OauthConnectionsModule {}

import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { corsFor } from "./env.js";
import { paidModules } from "./paid.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule.with(await paidModules()), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  // The value was validated when the app module loaded its configuration.
  const cors = corsFor(process.env["LOCKSMITH_WEB_ORIGINS"]);
  if (cors) app.enableCors(cors);
  await app.listen(Number(process.env["PORT"] ?? 3000));
}

void bootstrap();

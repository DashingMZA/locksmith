import { Body, Controller, Get, HttpCode, Inject, Param, Post, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { OrgBindingGuard } from "../auth/org-binding.guard.js";
import { pathId } from "../platform/paging.js";
import { NewSealedVersion, type SealKey } from "./sealed.schemas.js";
import { SealedService } from "./sealed.service.js";

/** Browser-sealed secret writes (t7). Nest-only: the Rust control plane has no core client to provision keys. */
@Controller("v1/projects/:projectId/environments/:environmentId")
@UseGuards(OrgBindingGuard)
export class SealedController {
  constructor(@Inject(SealedService) private readonly svc: SealedService) {}

  @Get("seal-key")
  sealKey(@Param("projectId") projectId: string, @Param("environmentId") environmentId: string): Promise<SealKey> {
    return this.svc.sealKey(pathId(projectId), pathId(environmentId));
  }

  @Post("secrets/:secretId/sealed-versions")
  @HttpCode(201)
  async create(
    @Param("projectId") projectId: string,
    @Param("environmentId") environmentId: string,
    @Param("secretId") secretId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const [pid, eid, sid] = [pathId(projectId), pathId(environmentId), pathId(secretId)];
    const version = await this.svc.create(pid, eid, sid, NewSealedVersion.parse(body));
    res.setHeader("Location", `/v1/projects/${pid}/environments/${eid}/secrets/${sid}/versions`);
    return version;
  }
}

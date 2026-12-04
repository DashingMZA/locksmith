import { Inject, Injectable } from "@nestjs/common";
import type { Service } from "@locksmith/service-catalog";
import { sql } from "kysely";
import { AUDIT_SINK, type AdminAuditEvent, type AuditSink, DEV_AUTH_ACTOR } from "../audit/audit-sink.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService } from "../tenant/tenant.service.js";
import {
  type BindingKind,
  type GatewayBinding,
  GatewayBindingUpdate,
  NewGatewayBinding,
  type OrgBindingsDocument,
  parseSpec,
  PinRequest,
} from "./gateway-bindings.schemas.js";

/** Most bindings an org may have: the gateway reads them all on every refresh (at most 256 KB). */
const MAX_BINDINGS = 200;

type Row = {
  id: string;
  kind: string;
  name: string;
  spec: unknown;
  source: string;
  pinned_by: string | null;
  created_at: unknown;
  updated_at: unknown;
};
const COLUMNS = ["id", "kind", "name", "spec", "source", "pinned_by", "created_at", "updated_at"] as const;

const toBinding = (r: Row): GatewayBinding => ({
  id: r.id,
  kind: r.kind as BindingKind,
  name: r.name,
  spec: r.spec as Record<string, unknown>,
  source: r.source as GatewayBinding["source"],
  pinned_by: r.pinned_by,
  created_at: new Date(r.created_at as string).toISOString(),
  updated_at: new Date(r.updated_at as string).toISOString(),
});

/**
 * The org's gateway bindings (GW-1): the shared cloud gateway reads them through
 * `GET /internal/v1/gateway/org-bindings` within 10 seconds of a change. Writes run in the request's tenant
 * transaction and append their ledger event before it commits. Only an owner or admin may change a binding, since
 * it decides where a secret may be sent; any member may read them (no binding holds a secret value).
 */
@Injectable()
export class GatewayBindingsService {
  constructor(
    @Inject(TenantService) private readonly tenant: TenantService,
    @Inject(AUDIT_SINK) private readonly audit: AuditSink,
  ) {}

  private ctx() {
    const me = this.tenant.userId();
    const actor: AdminAuditEvent["actor"] = me ? { type: "user", id: me } : DEV_AUTH_ACTOR;
    return { orgId: this.tenant.orgId()!, tx: this.tenant.tx(), actor, me };
  }

  /** Owner or admin, as for every write that changes who can reach what (dev-auth writes have no role). */
  private writer() {
    const c = this.ctx();
    const role = this.tenant.role();
    if (c.me && role !== "owner" && role !== "admin") throw new ProblemException("forbidden");
    return c;
  }

  /** The secret must be one of the org's (RLS scopes the read). */
  private async requireSecret(secretId: string): Promise<void> {
    const found = await this.tenant
      .tx()
      .selectFrom("secrets")
      .select("id")
      .where("id", "=", secretId)
      .executeTakeFirst();
    if (!found) throw new ProblemException("validation", "spec.secret_id is not a secret of this org");
  }

  /** `GET /v1/gateway-bindings`: by name. */
  async list(): Promise<GatewayBinding[]> {
    const rows = await this.ctx()
      .tx.selectFrom("gateway_binding_defs")
      .select(COLUMNS)
      .orderBy("name")
      .limit(MAX_BINDINGS)
      .execute();
    return rows.map(toBinding);
  }

  /** `POST /v1/gateway-bindings`. A name or secret already bound in that kind is a `409`. */
  async create(body: unknown): Promise<GatewayBinding> {
    const input = NewGatewayBinding.parse(body);
    const { orgId, tx, actor, me } = this.writer();
    await this.requireSecret(String(input.spec.secret_id));
    const count = await tx
      .selectFrom("gateway_binding_defs")
      .select(sql<number>`count(*)::int`.as("n"))
      .executeTakeFirstOrThrow();
    if (count.n >= MAX_BINDINGS) throw new ProblemException("conflict", `an org has at most ${MAX_BINDINGS} bindings`);
    const row = await tx
      .insertInto("gateway_binding_defs")
      .values({
        org_id: orgId,
        kind: input.kind,
        name: input.name,
        spec: JSON.stringify(input.spec),
        created_by: me ?? null,
      })
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    await this.record("binding.created", orgId, actor, row.id, input.kind, String(input.spec.secret_id));
    return toBinding(row);
  }

  /** `PUT /v1/gateway-bindings/{binding_id}`: replaces the name and spec; the kind stays. */
  async replace(id: string, body: unknown): Promise<GatewayBinding> {
    const input = GatewayBindingUpdate.parse(body);
    const { orgId, tx, actor } = this.writer();
    const current = await tx.selectFrom("gateway_binding_defs").select("kind").where("id", "=", id).executeTakeFirst();
    if (!current) throw new ProblemException("not-found");
    const kind = current.kind as BindingKind;
    const spec = parseSpec(kind, input.spec);
    await this.requireSecret(String(spec.secret_id));
    const row = await tx
      .updateTable("gateway_binding_defs")
      // A person's edit makes any binding theirs, a catalog or first-use one included.
      .set({
        name: input.name,
        spec: JSON.stringify(spec),
        source: "manual",
        pinned_by: null,
        updated_at: sql<Date>`now()`,
      })
      .where("id", "=", id)
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    await this.record("binding.updated", orgId, actor, id, kind, String(spec.secret_id));
    return toBinding(row);
  }

  /** `DELETE /v1/gateway-bindings/{binding_id}`: the row is kept in `deleted_rows` until the purge. */
  async remove(id: string): Promise<void> {
    const { orgId, tx, actor } = this.writer();
    const row = await tx
      .deleteFrom("gateway_binding_defs")
      .where("id", "=", id)
      .returning(["kind", "spec"])
      .executeTakeFirst();
    if (!row) throw new ProblemException("not-found");
    const spec = row.spec as { secret_id?: unknown };
    await this.record("binding.deleted", orgId, actor, id, row.kind, String(spec.secret_id ?? ""));
  }

  /**
   * `POST /internal/v1/gateway/org-bindings/pin` (gateway only, GW-2): pins a secret with no binding to the origin an
   * agent relayed it to, and returns the secret's relay binding either way. Create-only: a secret with any binding
   * keeps it (a relay binding is returned as it is; another kind is a `409`), so the gateway can never widen one.
   * Concurrent pins from several gateway instances end with one row: the per-kind unique index decides.
   */
  async pin(body: unknown) {
    const input = PinRequest.parse(body);
    const { orgId, tx } = this.ctx();
    await this.requireSecret(input.secret_id);
    const agent = await tx.selectFrom("agents").select("id").where("id", "=", input.agent_id).executeTakeFirst();
    if (!agent) throw new ProblemException("validation", "agent_id is not an agent of this org");
    const bound = () =>
      tx
        .selectFrom("gateway_binding_defs")
        .select(["id", "kind", "spec"])
        .where(sql<string>`spec ->> 'secret_id'`, "=", input.secret_id)
        .execute();
    const relayOf = (rows: { kind: string; spec: unknown }[]) => {
      const relay = rows.find((r) => r.kind === "http");
      if (!relay) throw new ProblemException("conflict", "the secret is bound for another kind, or the name is taken");
      const s = relay.spec as Record<string, string>;
      return { secret_id: s["secret_id"], origin: s["origin"], header: s["header"], template: s["template"] };
    };
    // A secret that has any binding keeps it: never add a relay binding next to another kind's.
    const existing = await bound();
    if (existing.length > 0) return relayOf(existing);
    const host = new URL(input.origin).hostname;
    const slug =
      host
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 24) || "host";
    const spec = { secret_id: input.secret_id, origin: input.origin, header: input.header, template: input.template };
    const made = await tx
      .insertInto("gateway_binding_defs")
      .values({
        org_id: orgId,
        kind: "http",
        name: `${slug}-${input.secret_id.slice(0, 6)}`.replace(/^-/, ""),
        spec: JSON.stringify(spec),
        source: "first_use",
        pinned_by: input.agent_id,
      })
      .onConflict((oc) => oc.doNothing())
      .returning(["id"])
      .executeTakeFirst();
    const pinned = relayOf(await bound());
    if (made) {
      await this.audit.appendAdmin({
        kind: "binding.pinned",
        orgId,
        actor: { type: "agent", id: input.agent_id },
        target: { type: "org", id: orgId },
        attrs: { binding_id: made.id, binding_kind: "http", secret_id: input.secret_id, host },
      });
    }
    return pinned;
  }

  /**
   * A known service's relay binding for `secretId` (GW-2), called when a version of it is saved with a detected
   * service. A secret with no binding gets one (`source = catalog`); a catalog binding for another service is
   * replaced; a binding a person or a first use set is kept. Runs in the request's tenant transaction, so it commits
   * with the version. The secret writer needs no binding rights: the origin, header and template come from the
   * catalog, never from the request.
   */
  async bindCatalog(secretId: string, service: Service): Promise<void> {
    const { orgId, tx, actor, me } = this.ctx();
    const spec = { secret_id: secretId, origin: service.origin, header: service.header, template: service.template };
    const rows = await tx
      .selectFrom("gateway_binding_defs")
      .select(["id", "kind", "source", "spec"])
      .where(sql<string>`spec ->> 'secret_id'`, "=", secretId)
      .execute();
    if (rows.length === 0) {
      const made = await tx
        .insertInto("gateway_binding_defs")
        .values({
          org_id: orgId,
          kind: "http",
          name: `${service.id}-${secretId.slice(0, 6)}`,
          spec: JSON.stringify(spec),
          source: "catalog",
          created_by: me ?? null,
        })
        .onConflict((oc) => oc.doNothing())
        .returning(["id"])
        .executeTakeFirst();
      if (made) await this.record("binding.created", orgId, actor, made.id, "http", secretId);
      return;
    }
    const mine = rows.find((r) => r.kind === "http" && r.source === "catalog");
    if (!mine || JSON.stringify(mine.spec) === JSON.stringify(spec)) return;
    await tx
      .updateTable("gateway_binding_defs")
      .set({ spec: JSON.stringify(spec), updated_at: sql<Date>`now()` })
      .where("id", "=", mine.id)
      .execute();
    await this.record("binding.updated", orgId, actor, mine.id, "http", secretId);
  }

  private async record(
    kind: "binding.created" | "binding.updated" | "binding.deleted",
    orgId: string,
    actor: AdminAuditEvent["actor"],
    bindingId: string,
    bindingKind: string,
    secretId: string,
  ): Promise<void> {
    await this.audit.appendAdmin({
      kind,
      orgId,
      actor,
      target: { type: "org", id: orgId },
      attrs: { binding_id: bindingId, binding_kind: bindingKind, ...(secretId ? { secret_id: secretId } : {}) },
    });
  }

  /**
   * `GET /internal/v1/gateway/org-bindings` (gateway only): the org's bindings as the gateway's bindings document.
   * Each row's spec was validated when written; an `mcp` row's name is the upstream's name.
   */
  async document(): Promise<OrgBindingsDocument> {
    const { orgId, tx } = this.ctx();
    const rows = await tx
      .selectFrom("gateway_binding_defs")
      .select(["kind", "name", "spec"])
      .orderBy("id")
      .limit(MAX_BINDINGS)
      .execute();
    const doc: OrgBindingsDocument = { org_id: orgId, binding: [], git_binding: [], aws_binding: [], mcp_upstream: [] };
    for (const r of rows) {
      const spec = r.spec as Record<string, unknown>;
      if (r.kind === "http") doc.binding.push(spec);
      else if (r.kind === "git") doc.git_binding.push(spec);
      else if (r.kind === "aws") doc.aws_binding.push(spec);
      else if (r.kind === "mcp") doc.mcp_upstream.push({ name: r.name, ...spec });
    }
    return doc;
  }
}

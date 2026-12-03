import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { AUDIT_SINK, type AdminAuditEvent, type AuditSink } from "../audit/audit-sink.js";
import { type Page, paged } from "../platform/paging.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService, type Tx } from "../tenant/tenant.service.js";
import type { Member } from "./members.schemas.js";
import {
  ICON_DATA_URL,
  MAX_ICON_CHARS,
  MAX_NAME_CHARS,
  type Org,
  type OrgListItem,
  type OrgRole,
} from "./orgs.schemas.js";

const COLS = ["id", "name", "region", "created_at", "updated_at"] as const;

type Row = { id: string; name: string; region: string; created_at: Date; updated_at: Date };
const toOrg = (r: Row): Org => ({
  id: r.id,
  name: r.name,
  region: r.region,
  created_at: new Date(r.created_at).toISOString(),
  updated_at: new Date(r.updated_at).toISOString(),
});

/** Rust `validate_name`: not blank, at most 200 characters. */
export function validateName(name: string): void {
  if (name.trim() === "") throw new ProblemException("validation", "`name` must not be empty");
  if ([...name].length > MAX_NAME_CHARS)
    throw new ProblemException("validation", `\`name\` must be at most ${MAX_NAME_CHARS} characters`);
}

/** UUIDv7 (RFC 9562): 48-bit millisecond timestamp, then random bits. */
export function uuidv7(now = Date.now()): string {
  const b = Buffer.from(randomUUID().replaceAll("-", ""), "hex");
  b.writeUIntBE(now, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

@Injectable()
export class OrgsService {
  constructor(
    @Inject(TenantService) private readonly tenant: TenantService,
    @Inject(AUDIT_SINK) private readonly audit: AuditSink,
  ) {}

  private event(kind: AdminAuditEvent["kind"], orgId: string, me: string): Promise<void> {
    // Ids only: the name of an org never goes to the ledger.
    return this.audit.appendAdmin({
      kind,
      orgId,
      actor: { type: "user", id: me },
      target: { type: "org", id: orgId },
      attrs: {},
    });
  }

  /** The signed-in person acting in the bound org as an owner, or as an admin too when `admin` is set. */
  private manager(admin: boolean): { me: string; orgId: string; tx: Tx } {
    const me = this.tenant.userId();
    // The dev header names an org but nobody to hold accountable (as for member management).
    if (!me) throw new ProblemException("unauthenticated");
    const role = this.tenant.role();
    if (role !== "owner" && !(admin && role === "admin")) throw new ProblemException("forbidden");
    return { me, orgId: this.tenant.orgId()!, tx: this.tenant.tx() };
  }

  /**
   * The id is bound as the org context, and the inserts run through row-level security. With `owner` (a signed-in
   * person) it is a team org: they become its owner and `org.created` goes to the ledger. Without, it is the
   * dev-only create, which records nothing, as before.
   *
   * The ledger is appended by the Rust core on its own connection, and its rows reference the org, so the org must
   * be committed first (T6 decision 8: write, append, undo on a failed append).
   */
  async create(name: string, owner?: string): Promise<Org> {
    validateName(name);
    const id = uuidv7();
    const org = await this.tenant.run(id, async (tx) => {
      const row = await tx.insertInto("orgs").values({ id, name }).returning(COLS).executeTakeFirstOrThrow();
      if (owner) await tx.insertInto("memberships").values({ org_id: id, user_id: owner, role: "owner" }).execute();
      return toOrg(row);
    });
    if (owner) {
      await this.event("org.created", id, owner).catch(async (e: unknown) => {
        // Nothing is deleted for real: the unaudited org is marked deleted, so nobody can list or select it.
        await this.tenant.run(id, (tx) =>
          tx
            .updateTable("orgs")
            .set({ deleted_at: sql<Date>`now()` })
            .where("id", "=", id)
            .execute(),
        );
        throw e;
      });
    }
    return org;
  }

  /** `GET /v1/orgs/current/icon`: the bound org's icon, for anyone in it. */
  async icon(): Promise<string | null> {
    const row = await this.tenant
      .tx()
      .selectFrom("orgs")
      .select("icon")
      .where("id", "=", this.tenant.orgId()!)
      .executeTakeFirst();
    return row?.icon ?? null;
  }

  /**
   * `PUT /v1/orgs/current/icon`: an owner or admin sets the bound org's icon, or clears it with null. The icon is
   * how the workspace looks, not who may do what, so it is not an audit event.
   */
  async setIcon(icon: string | null): Promise<string | null> {
    const { orgId, tx } = this.manager(true);
    if (icon !== null && (icon.length > MAX_ICON_CHARS || !ICON_DATA_URL.test(icon)))
      throw new ProblemException(
        "validation",
        "`icon` must be a base64 PNG, JPEG, WebP or SVG data URL of at most 64 KB",
      );
    await tx
      .updateTable("orgs")
      .set({ icon, updated_at: sql<Date>`now()` })
      .where("id", "=", orgId)
      .execute();
    return icon;
  }

  /** `PATCH /v1/orgs/{org_id}`: an owner or admin renames the bound org. */
  async rename(name: string): Promise<Org> {
    const { me, orgId, tx } = this.manager(true);
    validateName(name);
    const row = await tx
      .updateTable("orgs")
      .set({ name, updated_at: sql<Date>`now()` })
      .where("id", "=", orgId)
      .returning(COLS)
      .executeTakeFirstOrThrow();
    await this.event("org.renamed", orgId, me);
    return toOrg(row);
  }

  /**
   * `DELETE /v1/orgs/{org_id}`: an owner deletes the bound team org, refused while it holds a secret. Everything
   * runs in the request's transaction, so a failed ledger append undoes all of it.
   *
   * It is a soft delete, like every delete in Locksmith: the org is marked `deleted_at` and from then on no
   * request can act in it (`TenantService.run` and the Rust `Database::with_org` both refuse to bind it), so it is
   * on nobody's list and cannot be selected. Its rows and its ledger stay until the retention purge that
   * regulations require, which is a later change. Open invites and MCP clients are revoked, because they are
   * accepted or used without binding the org first.
   */
  async remove(): Promise<void> {
    const { me, orgId, tx } = this.manager(false);
    // A request with no org selected acts in the personal org, so it must always exist.
    const personal = await tx.selectFrom("users").select("id").where("personal_org_id", "=", orgId).executeTakeFirst();
    if (personal) throw new ProblemException("conflict", "a personal organization cannot be deleted");
    const secret = await tx.selectFrom("secrets").select("id").where("org_id", "=", orgId).executeTakeFirst();
    if (secret) throw new ProblemException("conflict", "the organization still has secrets");
    const now = sql<Date>`now()`;
    await tx
      .updateTable("invites")
      .set({ revoked_at: now })
      .where("org_id", "=", orgId)
      .where("accepted_at", "is", null)
      .where("revoked_at", "is", null)
      .execute();
    await tx
      .updateTable("mcp_clients")
      .set({ revoked_at: now })
      .where("org_id", "=", orgId)
      .where("revoked_at", "is", null)
      .execute();
    await tx.updateTable("orgs").set({ deleted_at: now }).where("id", "=", orgId).execute();
    await this.event("org.deleted", orgId, me);
  }

  /** The bound org, read in the request's tenant transaction. */
  async bound(orgId: string, tx: Tx = this.tenant.tx()): Promise<Org> {
    const row = await tx.selectFrom("orgs").select(COLS).where("id", "=", orgId).executeTakeFirst();
    if (!row) throw new ProblemException("not-found");
    return toOrg(row);
  }

  /**
   * The orgs the signed-in person belongs to, with their role in each (T6 decision 7): `app.login_user`
   * shows the caller's own memberships, and the orgs they name, beyond the bound org. The dev header
   * names an org but no person, so it lists the bound org alone, as `owner` (the header already acts
   * with full rights in that org).
   */
  async mine(page: Page): Promise<{ items: OrgListItem[]; next?: string }> {
    const tx = this.tenant.tx();
    const userId = this.tenant.userId();
    if (!userId) {
      let q = tx.selectFrom("orgs").select(["id", "name"]).where("id", "=", this.tenant.orgId()!);
      if (page.after) q = q.where("id", ">", page.after);
      const rows = await q.execute();
      return { items: rows.map((r) => ({ ...r, personal: false, role: "owner" as const })) };
    }
    await sql`select set_config('app.login_user', ${userId}, true)`.execute(tx);
    let q = tx
      .selectFrom("memberships as m")
      .innerJoin("orgs as o", "o.id", "m.org_id")
      .innerJoin("users as u", "u.id", "m.user_id")
      .select(["o.id", "o.name", "m.role", sql<boolean>`u.personal_org_id = o.id`.as("personal")])
      .where("m.user_id", "=", userId)
      .where("o.deleted_at", "is", null);
    if (page.after) q = q.where("o.id", ">", page.after);
    const rows = await q
      .orderBy("o.id")
      .limit(page.limit + 1)
      .execute();
    return paged(
      rows.map((r) => ({ id: r.id, name: r.name, personal: r.personal, role: r.role as OrgRole })),
      page,
    );
  }

  /** Members of the bound org, ordered by user id (the cursor). */
  async members(page: Page): Promise<{ items: Member[]; next?: string }> {
    let q = this.tenant
      .tx()
      .selectFrom("memberships as m")
      .innerJoin("users as u", "u.id", "m.user_id")
      .select(["m.user_id as id", "u.email", "m.role", "m.created_at"])
      .where("m.org_id", "=", this.tenant.orgId()!);
    if (page.after) q = q.where("m.user_id", ">", page.after);
    const rows = await q
      .orderBy("m.user_id")
      .limit(page.limit + 1)
      .execute();
    const p = paged(rows, page);
    return {
      ...p,
      items: p.items.map((r) => ({
        user_id: r.id,
        email: r.email,
        role: r.role as OrgRole,
        created_at: new Date(r.created_at).toISOString(),
      })),
    };
  }
}

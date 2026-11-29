import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { type Page, paged } from "../platform/paging.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService, type Tx } from "../tenant/tenant.service.js";
import type { Member } from "./members.schemas.js";
import { MAX_NAME_CHARS, type Org, type OrgListItem, type OrgRole } from "./orgs.schemas.js";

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
  constructor(@Inject(TenantService) private readonly tenant: TenantService) {}

  /** Dev-only create: the id is bound as the org context, and the insert runs through row-level security. */
  async create(name: string): Promise<Org> {
    validateName(name);
    const id = uuidv7();
    return this.tenant.run(id, async (tx) => {
      const row = await tx.insertInto("orgs").values({ id, name }).returning(COLS).executeTakeFirstOrThrow();
      return toOrg(row);
    });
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
      .where("m.user_id", "=", userId);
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

import { Inject, Injectable } from "@nestjs/common";
import { sql } from "kysely";
import { z } from "zod";
import { parsePageQuery } from "../platform/paging.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService } from "../tenant/tenant.service.js";
import type { AuditEvent, AuditStatus } from "./audit.schemas.js";

const iso = (d: Date) => new Date(d).toISOString();
const hex = (b: Buffer) => Buffer.from(b).toString("hex");
/** Postgres bigint comes back as a string; seqs and counts stay far below 2^53 (Rust serialises i64 as a JSON number). */
const num = (v: string | number | bigint) => Number(v);
const numOrNull = (v: string | number | bigint | null) => (v === null ? null : Number(v));

/** The cursor is the last `seq` returned: big-endian i64 as canonical base64url, so paging is stable under appends. */
const encodeCursor = (seq: string) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64BE(BigInt(seq));
  return b.toString("base64url");
};

function decodeCursor(cursor: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  const bytes = Buffer.from(cursor, "base64url");
  if (bytes.length !== 8 || bytes.toString("base64url") !== cursor) return null;
  const seq = bytes.readBigInt64BE();
  return seq >= 1n ? seq.toString() : null;
}

/** Most values one list filter takes, and the longest search text (Rust `MAX_FILTER_VALUES`, `MAX_Q`). */
const MAX_FILTER_VALUES = 50;
const MAX_Q = 100;
const CODE = /^[a-z][a-z0-9_.]{0,63}$/;
const REF = /^[a-z]+:[a-z0-9_.-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** RFC 3339 with a zone, as Rust's `time` parses it. */
const RFC3339 = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

const FilterQuery = z.strictObject({
  limit: z.string().optional(),
  cursor: z.string().optional(),
  kind: z.string().optional(),
  actor: z.string().optional(),
  actor_type: z.string().optional(),
  target: z.string().optional(),
  result: z.string().optional(),
  project: z.string().optional(),
  environment: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  q: z.string().optional(),
});

/** The checked filters of a list query (Rust `Filters`). Empty lists filter nothing. */
export interface AuditFilters {
  kinds: string[];
  kindPrefixes: string[];
  actors: string[];
  actorTypes: string[];
  targets: string[];
  results: string[];
  projects: string[];
  environments: string[];
  from: Date | null;
  to: Date | null;
  q: string | null;
}

const bad = (field: string, why = "is not valid") => new ProblemException("validation", `\`${field}\` ${why}`);

function list(field: string, raw: string | undefined, ok: (v: string) => boolean): string[] {
  if (raw === undefined) return [];
  const vals = raw.split(",");
  if (vals.length > MAX_FILTER_VALUES || !vals.every(ok)) throw bad(field);
  return vals;
}

function instant(field: string, raw: string | undefined): Date | null {
  if (raw === undefined) return null;
  const d = new Date(raw);
  if (!RFC3339.test(raw) || Number.isNaN(d.getTime())) throw bad(field, "is not an RFC 3339 time");
  return d;
}

const uuids = (field: string, raw: string | undefined) =>
  list(field, raw, (v) => UUID.test(v)).map((v) => v.toLowerCase());

/** The filters of `GET /v1/audit/events` (Rust `AuditEventParams::filters`); throws a 400 naming only the field. */
export function parseAuditFilters(raw: unknown): AuditFilters {
  const parsed = FilterQuery.safeParse(raw);
  if (!parsed.success) throw new ProblemException("validation", "invalid query parameters");
  const p = parsed.data;
  const kinds: string[] = [];
  const kindPrefixes: string[] = [];
  for (const k of list("kind", p.kind, (v) => CODE.test(v.endsWith(".*") ? v.slice(0, -2) : v)))
    if (k.endsWith("*")) kindPrefixes.push(k.slice(0, -1));
    else kinds.push(k);
  const q = p.q?.trim() || null;
  if (q !== null && [...q].length > MAX_Q) throw bad("q", `is longer than ${MAX_Q} characters`);
  return {
    kinds,
    kindPrefixes,
    actors: list("actor", p.actor, (v) => REF.test(v)),
    actorTypes: list("actor_type", p.actor_type, (v) => ["agent", "user", "service"].includes(v)),
    targets: list("target", p.target, (v) => REF.test(v)),
    results: list("result", p.result, (v) => ["ok", "pending", "failed"].includes(v)),
    projects: uuids("project", p.project),
    environments: uuids("environment", p.environment),
    from: instant("from", p.from),
    to: instant("to", p.to),
    q: q?.toLowerCase() ?? null,
  };
}

/**
 * The audit ledger, read side (Rust `api/audit.rs`). Reads only, in the request's tenant transaction, so row-level
 * security shows an org nothing but its own ledger. Rows hold identifiers and public chain digests, never a secret.
 */
@Injectable()
export class AuditReadsService {
  constructor(@Inject(TenantService) private readonly tenant: TenantService) {}

  async events(raw: unknown): Promise<{ items: AuditEvent[]; next?: string }> {
    const f = parseAuditFilters(raw);
    // The query parsed above, so it is an object of strings; the page part is checked like every other list.
    const { limit: l, cursor: c } = raw as { limit?: string; cursor?: string };
    const { limit, cursor } = parsePageQuery({
      ...(l === undefined ? {} : { limit: l }),
      ...(c === undefined ? {} : { cursor: c }),
    });
    let before: string | null = null;
    if (cursor !== undefined) {
      before = decodeCursor(cursor);
      if (before === null) throw new ProblemException("validation", "`cursor` is not valid");
    }
    // Every filter is a bound parameter, the same query as Rust `LIST_SQL`. Project and environment match an event
    // whose target is one of their secrets, or whose attributes name one (a grant's `secret_id`).
    const arr = (v: string[]) => sql`${v}::text[]`;
    const inSecrets = (col: "project_id" | "environment_id", ids: string[]) =>
      sql<boolean>`exists (select 1 from secrets s where s.${sql.ref(col)} = any(${ids}::uuid[])
        and (e.target = 'secret:' || s.id or strpos(e.attrs::text, s.id::text) > 0))`;
    let q = this.tenant
      .tx()
      .selectFrom("audit_events as e")
      .select(["seq", "id", "at", "kind", "actor", "target", "outcome", "attrs", "prev_hash", "hash"]);
    if (before !== null) q = q.where("seq", "<", before);
    if (f.kinds.length || f.kindPrefixes.length)
      q = q.where(
        sql<boolean>`(kind = any(${arr(f.kinds)})
          or exists (select 1 from unnest(${arr(f.kindPrefixes)}) p where starts_with(kind, p)))`,
      );
    if (f.actors.length) q = q.where(sql<boolean>`actor = any(${arr(f.actors)})`);
    if (f.actorTypes.length) q = q.where(sql<boolean>`split_part(actor, ':', 1) = any(${arr(f.actorTypes)})`);
    if (f.targets.length) q = q.where(sql<boolean>`target = any(${arr(f.targets)})`);
    if (f.results.length)
      q = q.where(
        sql<boolean>`(case outcome when 'ok' then 'ok' when 'pending' then 'pending' else 'failed' end) = any(${arr(f.results)})`,
      );
    if (f.projects.length) q = q.where(inSecrets("project_id", f.projects));
    if (f.environments.length) q = q.where(inSecrets("environment_id", f.environments));
    if (f.from) q = q.where("at", ">=", f.from);
    if (f.to) q = q.where("at", "<", f.to);
    if (f.q) {
      const t = f.q;
      q = q.where(
        sql<boolean>`(strpos(lower(kind || ' ' || actor || ' ' || coalesce(target, '') || ' ' || attrs::text), ${t}) > 0
          or actor in (select 'agent:' || a.id from agents a where strpos(lower(a.name), ${t}) > 0)
          or target in (select 'agent:' || a.id from agents a where strpos(lower(a.name), ${t}) > 0)
          or target in (select 'secret:' || s.id from secrets s where strpos(lower(s.name), ${t}) > 0)
          or actor in (select 'user:' || u.id from memberships m join users u on u.id = m.user_id
                       where strpos(lower(u.email), ${t}) > 0))`,
      );
    }
    const rows = await q
      .orderBy("seq", "desc")
      .limit(limit + 1)
      .execute();
    const items: AuditEvent[] = rows.slice(0, limit).map((r) => ({
      seq: num(r.seq),
      id: r.id,
      at: iso(r.at),
      kind: r.kind,
      actor: r.actor,
      ...(r.target === null ? {} : { target: r.target }),
      outcome: r.outcome,
      attrs: r.attrs as Record<string, unknown>,
      prev_digest: hex(r.prev_hash),
      digest: hex(r.hash),
    }));
    return rows.length > limit ? { items, next: encodeCursor(String(rows[limit - 1]!.seq)) } : { items };
  }

  async status(): Promise<AuditStatus> {
    const tx = this.tenant.tx();
    const head = await tx.selectFrom("audit_heads").select("seq").executeTakeFirst();
    const cp = await tx
      .selectFrom("audit_checkpoints")
      .select(["seq", "hash", "at", "key_id"])
      .orderBy("seq", "desc")
      .limit(1)
      .executeTakeFirst();
    const vr = await tx
      .selectFrom("audit_verify_runs")
      .select([
        "id",
        "mode",
        "started_at",
        "finished_at",
        "ok",
        "events",
        "checkpoints",
        "broken_seq",
        "break_kind",
        "truncated_at",
      ])
      .orderBy("finished_at", "desc")
      .orderBy("id", "desc")
      .limit(1)
      .executeTakeFirst();
    return {
      head_seq: head ? num(head.seq) : 0,
      ...(cp
        ? { latest_checkpoint: { seq: num(cp.seq), digest: hex(cp.hash), at: iso(cp.at), key_id: cp.key_id } }
        : {}),
      ...(vr
        ? {
            latest_verify: {
              id: vr.id,
              mode: vr.mode,
              started_at: iso(vr.started_at),
              finished_at: iso(vr.finished_at),
              ok: vr.ok,
              events: num(vr.events),
              checkpoints: num(vr.checkpoints),
              ...(vr.broken_seq === null ? {} : { broken_seq: numOrNull(vr.broken_seq) }),
              ...(vr.break_kind === null ? {} : { break_kind: vr.break_kind }),
              ...(vr.truncated_at === null ? {} : { truncated_at: numOrNull(vr.truncated_at) }),
            },
          }
        : {}),
    };
  }
}

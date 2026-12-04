import { z } from "zod";

/** Query of `GET /v1/audit/events` (Rust `AuditEventParams`): a page plus filters that combine with AND. */
export const AuditEventQuerySchema = z.object({
  limit: z.number().int().min(0).optional().describe("Page size, 1 to 100 (default 50)."),
  cursor: z.string().optional().describe("Opaque cursor: the `next` value of the previous page."),
  kind: z
    .string()
    .optional()
    .describe("Event codes, comma-separated. `relay.*` matches every code that starts with `relay.`."),
  actor: z.string().optional().describe("Actors, comma-separated: `agent:<id>`, `user:<id>` or `service:<code>`."),
  actor_type: z.string().optional().describe("Kinds of actor, comma-separated: `agent`, `user` or `service`."),
  target: z.string().optional().describe("Targets, comma-separated: `secret:<id>`, `agent:<id>`, `grant:<id>`, ..."),
  result: z.string().optional().describe("Results, comma-separated: `ok`, `pending`, or `failed` (any other outcome)."),
  project: z
    .string()
    .optional()
    .describe(
      "Project ids, comma-separated: only events about their secrets (the target, or named in the attributes).",
    ),
  environment: z.string().optional().describe("Environment ids, comma-separated: only events about their secrets."),
  from: z.string().optional().describe("RFC 3339; events at or after it."),
  to: z.string().optional().describe("RFC 3339; events before it."),
  q: z
    .string()
    .optional()
    .describe(
      "Text to find, case-insensitive, in the code, actor, target or attributes, or the name of the agent or secret, or the member's email. At most 100 characters.",
    ),
});

/** Response schemas of the audit reads, for the OpenAPI registry (Rust `api/audit.rs`). */
export const AuditEventSchema = z.object({
  seq: z.number().int(),
  id: z.string(),
  at: z.string(),
  kind: z.string(),
  actor: z.string(),
  target: z.string().nullable().optional(),
  outcome: z.string(),
  attrs: z.record(z.string(), z.unknown()),
  prev_digest: z.string(),
  digest: z.string(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

const AuditCheckpointSchema = z.object({
  seq: z.number().int(),
  digest: z.string(),
  at: z.string(),
  key_id: z.string(),
});

const AuditVerifyRunSchema = z.object({
  id: z.string(),
  mode: z.string(),
  started_at: z.string(),
  finished_at: z.string(),
  ok: z.boolean(),
  events: z.number().int(),
  checkpoints: z.number().int(),
  broken_seq: z.number().int().nullable().optional(),
  break_kind: z.string().nullable().optional(),
  truncated_at: z.number().int().nullable().optional(),
});

export const AuditStatusSchema = z.object({
  head_seq: z.number().int(),
  latest_checkpoint: AuditCheckpointSchema.nullable().optional(),
  latest_verify: AuditVerifyRunSchema.nullable().optional(),
});
export type AuditStatus = z.infer<typeof AuditStatusSchema>;

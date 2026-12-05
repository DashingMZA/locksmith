-- Session detail page (2026-12-05): every gateway event names the agent session it belongs to.
--
-- 1. A session is one agent token used for one kind on one slug (0026). The heartbeat and the event append both open it
--    by that key, so it becomes unique: the two paths then always land on the same row (`INSERT ... ON CONFLICT`).
--    Duplicates from concurrent heartbeats are folded into the oldest row first; the newer ones leave the table and are
--    kept in `deleted_rows` like every delete (0028).
-- 2. A gateway event carries the session's id as the `session_id` attribute (never the token or its `jti`). The
--    session page reads an org's events by that attribute, so it gets an index.
SET LOCAL ROLE locksmith_owner;

-- `agent_sessions` is FORCE'd and the migration role has no tenant bound, so lift FORCE for these statements and
-- restore it (same transaction, so it is never observable), as 0031 does.
ALTER TABLE agent_sessions NO FORCE ROW LEVEL SECURITY;
WITH ranked AS (
    SELECT id, first_value(id) OVER w AS keep,
           sum(calls) OVER w AS calls_all,
           max(last_seen_at) OVER w AS seen_all,
           min(revoked_at) OVER w AS revoked_any,
           row_number() OVER (PARTITION BY org_id, token_jti, kind, slug ORDER BY started_at, id) AS n
    FROM agent_sessions
    WINDOW w AS (PARTITION BY org_id, token_jti, kind, slug ORDER BY started_at, id
                 ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
)
UPDATE agent_sessions s
   SET calls = r.calls_all, last_seen_at = r.seen_all, revoked_at = coalesce(s.revoked_at, r.revoked_any)
  FROM ranked r
 WHERE r.n = 1 AND s.id = r.id
   AND EXISTS (SELECT 1 FROM ranked d WHERE d.keep = r.id AND d.n > 1);
DELETE FROM agent_sessions s
 USING (SELECT id, row_number() OVER (PARTITION BY org_id, token_jti, kind, slug ORDER BY started_at, id) AS n
          FROM agent_sessions) d
 WHERE d.id = s.id AND d.n > 1;
ALTER TABLE agent_sessions FORCE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX agent_sessions_use_key ON agent_sessions (org_id, token_jti, kind, slug);

-- The session page lists one session's events newest first.
CREATE INDEX audit_events_session_idx ON audit_events (org_id, ((attrs -> 'session_id' ->> 'id')), seq DESC)
    WHERE attrs ? 'session_id';

RESET ROLE;

//! The org-wide agent pause, revoked sessions and the live-session heartbeat (T8).
//!
//! Right after an agent token verifies, [`crate::auth::AgentAuth`] asks [`AccessCheck`] whether
//! the org's agents are paused or the token's `jti` was revoked, before any grant lookup or
//! decrypt (T8 design decision 2). The state is read from `GET /internal/v1/agent-access` with the
//! service token and reused for at most [`crate::ttl::MAX_CACHE_TTL`], so a pause or revoke takes
//! effect within 10 seconds. A read that fails is never served stale and never read as "nothing
//! is paused": every agent is refused until it succeeds (fail closed, decision 4).
//!
//! Every authorized use is also noted in [`SessionReporter`] by token id, kind and slug, and a
//! background task sends what was seen to `POST /internal/v1/agent-sessions` every
//! [`HEARTBEAT`], so the console lists the live sessions. A report that fails is dropped: the
//! next heartbeat sends the sessions again, and a missed one only makes a session look idle.
//!
//! Ids, kinds, slugs and times only; never a token, secret or address.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::AgentIdentity;
use crate::decrypt::{BoxFuture, ControlPlane};
use crate::ttl::TtlCell;

const ACCESS_PATH: &str = "internal/v1/agent-access";
const SESSIONS_PATH: &str = "internal/v1/agent-sessions";
const MAX_RESPONSE: usize = 256 * 1024;
/// How often the seen sessions are reported (T8 design decision 1). The control plane counts a
/// session live for three heartbeats.
pub const HEARTBEAT: Duration = Duration::from_secs(5);
/// Most sessions in one report (the control plane's limit).
const MAX_REPORTED: usize = 200;

/// What the gateway enforces right after token verification.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AccessState {
    pub paused: bool,
    pub revoked: HashSet<Uuid>,
}

/// The access state could not be read. Carries no response text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AccessError;

/// Why an agent was refused after its token verified.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// The org's agents are paused.
    Paused,
    /// This token's session was revoked.
    Revoked,
    /// The pause and revoke state could not be read (fail closed).
    Unavailable,
}

/// Reads the org's pause flag and revoked token ids.
pub trait AccessSource: Send + Sync {
    fn access(&self) -> BoxFuture<'_, Result<AccessState, AccessError>>;
}

#[derive(Deserialize)]
struct AccessBody {
    agents_paused: bool,
    revoked_jtis: Vec<Uuid>,
}

/// Parse the internal endpoint's answer.
pub fn parse_access(body: &[u8]) -> Result<AccessState, AccessError> {
    let b: AccessBody = serde_json::from_slice(body).map_err(|_| AccessError)?;
    Ok(AccessState {
        paused: b.agents_paused,
        revoked: b.revoked_jtis.into_iter().collect(),
    })
}

impl AccessSource for ControlPlane {
    fn access(&self) -> BoxFuture<'_, Result<AccessState, AccessError>> {
        Box::pin(async move {
            let body = self
                .internal_get(ACCESS_PATH, MAX_RESPONSE)
                .await
                .map_err(|_| AccessError)?;
            parse_access(&body)
        })
    }
}

/// The check [`crate::auth::AgentAuth`] runs after verifying a token: one read of the source
/// for at most the TTL. Errors are never cached.
pub struct AccessCheck {
    source: Arc<dyn AccessSource>,
    cell: TtlCell<AccessState>,
}

impl AccessCheck {
    /// `ttl` is clamped to [`crate::ttl::MAX_CACHE_TTL`]; zero reads the source every time.
    pub fn new(source: Arc<dyn AccessSource>, ttl: Duration) -> Self {
        Self {
            source,
            cell: TtlCell::new(ttl),
        }
    }

    /// `Ok` when an agent holding a token with `jti` may proceed. A token without a `jti`
    /// (signed before T8) cannot be revoked one by one, but is still stopped by a pause.
    pub async fn check(&self, jti: Option<Uuid>) -> Result<(), Refusal> {
        let state = self
            .cell
            .get_or_fetch(|| self.source.access())
            .await
            .map_err(|_| Refusal::Unavailable)?;
        if state.paused {
            return Err(Refusal::Paused);
        }
        if jti.is_some_and(|j| state.revoked.contains(&j)) {
            return Err(Refusal::Revoked);
        }
        Ok(())
    }
}

/// One session the gateway saw: a token, what it was used for.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
pub struct SeenSession {
    pub agent_id: Uuid,
    pub token_jti: Uuid,
    /// `http`, `git`, `aws`, `pg` or `mcp`.
    pub kind: &'static str,
    /// The secret id the session uses, or `agent` for the agent MCP endpoint: never a host.
    pub slug: String,
}

#[derive(Serialize)]
struct Report<'a> {
    items: &'a [SeenSession],
}

/// Sends a heartbeat to the control plane.
pub trait SessionSink: Send + Sync {
    fn report<'a>(&'a self, items: &'a [SeenSession]) -> BoxFuture<'a, Result<(), AccessError>>;
}

impl SessionSink for ControlPlane {
    fn report<'a>(&'a self, items: &'a [SeenSession]) -> BoxFuture<'a, Result<(), AccessError>> {
        Box::pin(async move {
            let body = serde_json::to_vec(&Report { items }).map_err(|_| AccessError)?;
            match self
                .internal_post_json(SESSIONS_PATH, body, MAX_RESPONSE)
                .await
            {
                Ok((204, _)) => Ok(()),
                _ => Err(AccessError),
            }
        })
    }
}

/// The sessions seen since the last heartbeat. Cheap to note from any request path.
#[derive(Default)]
pub struct SessionReporter {
    seen: Mutex<HashSet<SeenSession>>,
}

impl SessionReporter {
    /// Note that `agent` used its token for `kind` on `slug`. A token without a `jti` is not a
    /// session the console can revoke, so it is not reported.
    pub fn touch(&self, agent: &AgentIdentity, kind: &'static str, slug: impl Into<String>) {
        let Some(token_jti) = agent.jti else { return };
        let s = SeenSession {
            agent_id: agent.agent_id,
            token_jti,
            kind,
            slug: slug.into(),
        };
        self.seen
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(s);
    }

    /// Everything noted since the last call, at most [`MAX_REPORTED`] per batch.
    pub fn drain(&self) -> Vec<Vec<SeenSession>> {
        let seen = std::mem::take(&mut *self.seen.lock().unwrap_or_else(|e| e.into_inner()));
        let all: Vec<SeenSession> = seen.into_iter().collect();
        all.chunks(MAX_REPORTED).map(<[_]>::to_vec).collect()
    }

    /// Send what was seen every [`HEARTBEAT`] until the task is aborted.
    pub fn spawn(self: Arc<Self>, sink: Arc<dyn SessionSink>) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(HEARTBEAT);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tick.tick().await;
                self.flush(sink.as_ref()).await;
            }
        })
    }

    /// One heartbeat. Failures are logged by count only and not retried.
    pub async fn flush(&self, sink: &dyn SessionSink) {
        for batch in self.drain() {
            if sink.report(&batch).await.is_err() {
                tracing::warn!(sessions = batch.len(), "agent sessions not reported");
            }
        }
    }
}

/// Counts per kind, for tests and logs.
pub fn by_kind(items: &[SeenSession]) -> HashMap<&'static str, usize> {
    let mut m = HashMap::new();
    for s in items {
        *m.entry(s.kind).or_insert(0) += 1;
    }
    m
}

#[cfg(test)]
pub(crate) mod testkit {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A settable access state, or a failing source.
    #[derive(Default)]
    pub struct StubAccess {
        pub state: Mutex<AccessState>,
        pub fail: std::sync::atomic::AtomicBool,
        pub calls: AtomicUsize,
    }

    impl StubAccess {
        pub fn set(&self, s: AccessState) {
            *self.state.lock().unwrap() = s;
        }
    }

    impl AccessSource for StubAccess {
        fn access(&self) -> BoxFuture<'_, Result<AccessState, AccessError>> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let r = if self.fail.load(Ordering::SeqCst) {
                Err(AccessError)
            } else {
                Ok(self.state.lock().unwrap().clone())
            };
            Box::pin(async move { r })
        }
    }

    /// Records every report.
    #[derive(Default)]
    pub struct StubSink {
        pub reports: Mutex<Vec<Vec<SeenSession>>>,
    }

    impl SessionSink for StubSink {
        fn report<'a>(
            &'a self,
            items: &'a [SeenSession],
        ) -> BoxFuture<'a, Result<(), AccessError>> {
            self.reports.lock().unwrap().push(items.to_vec());
            Box::pin(async { Ok(()) })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testkit::{StubAccess, StubSink};
    use super::*;
    use std::sync::atomic::Ordering;

    const AGENT: Uuid = Uuid::from_u128(1);
    const ORG: Uuid = Uuid::from_u128(2);
    const JTI: Uuid = Uuid::from_u128(3);

    fn me(jti: Option<Uuid>) -> AgentIdentity {
        AgentIdentity {
            agent_id: AGENT,
            org_id: ORG,
            jti,
        }
    }

    #[test]
    fn parse_reads_the_state_and_refuses_garbage() {
        let s = parse_access(
            br#"{"agents_paused":true,"revoked_jtis":["00000000-0000-0000-0000-000000000003"]}"#,
        )
        .unwrap();
        assert!(s.paused);
        assert!(s.revoked.contains(&JTI));
        assert!(parse_access(b"{}").is_err());
        assert!(parse_access(br#"{"agents_paused":"no","revoked_jtis":[]}"#).is_err());
    }

    #[tokio::test]
    async fn pause_refuses_every_token_and_revoke_only_its_own() {
        let src = Arc::new(StubAccess::default());
        let check = AccessCheck::new(src.clone(), Duration::ZERO);
        assert_eq!(check.check(Some(JTI)).await, Ok(()));
        assert_eq!(check.check(None).await, Ok(()));

        src.set(AccessState {
            paused: false,
            revoked: HashSet::from([JTI]),
        });
        assert_eq!(check.check(Some(JTI)).await, Err(Refusal::Revoked));
        assert_eq!(check.check(Some(Uuid::from_u128(9))).await, Ok(()));
        assert_eq!(check.check(None).await, Ok(()));

        src.set(AccessState {
            paused: true,
            revoked: HashSet::new(),
        });
        assert_eq!(check.check(Some(JTI)).await, Err(Refusal::Paused));
        assert_eq!(check.check(None).await, Err(Refusal::Paused));

        src.set(AccessState::default());
        assert_eq!(check.check(None).await, Ok(()), "resume restores access");
    }

    #[tokio::test]
    async fn unreadable_state_fails_closed_and_is_never_cached() {
        let src = Arc::new(StubAccess::default());
        src.fail.store(true, Ordering::SeqCst);
        let check = AccessCheck::new(src.clone(), Duration::from_secs(5));
        assert_eq!(check.check(Some(JTI)).await, Err(Refusal::Unavailable));
        assert_eq!(check.check(Some(JTI)).await, Err(Refusal::Unavailable));
        assert_eq!(src.calls.load(Ordering::SeqCst), 2);
        src.fail.store(false, Ordering::SeqCst);
        assert_eq!(check.check(Some(JTI)).await, Ok(()));
        assert_eq!(check.check(Some(JTI)).await, Ok(()));
        assert_eq!(src.calls.load(Ordering::SeqCst), 3, "a success is cached");
    }

    #[tokio::test]
    async fn reporter_sends_each_session_once_per_heartbeat() {
        let r = SessionReporter::default();
        r.touch(&me(Some(JTI)), "http", "s1");
        r.touch(&me(Some(JTI)), "http", "s1");
        r.touch(&me(Some(JTI)), "mcp", "agent");
        r.touch(&me(None), "http", "s1");
        let sink = StubSink::default();
        r.flush(&sink).await;
        r.flush(&sink).await;
        let reports = sink.reports.lock().unwrap();
        assert_eq!(reports.len(), 1, "nothing new, nothing sent");
        assert_eq!(
            by_kind(&reports[0]),
            HashMap::from([("http", 1), ("mcp", 1)])
        );
        let json = serde_json::to_string(&Report { items: &reports[0] }).unwrap();
        assert!(!json.contains("Bearer"));
    }

    #[test]
    fn large_heartbeats_are_split() {
        let r = SessionReporter::default();
        for i in 0..(MAX_REPORTED + 1) {
            r.touch(&me(Some(Uuid::from_u128(i as u128 + 10))), "http", "s");
        }
        let batches = r.drain();
        assert_eq!(batches.len(), 2);
        assert_eq!(
            batches.iter().map(Vec::len).sum::<usize>(),
            MAX_REPORTED + 1
        );
    }
}

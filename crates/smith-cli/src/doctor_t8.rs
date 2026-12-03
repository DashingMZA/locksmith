//! Doctor check `agent.access` (T8 task 4.2): whether the gateway accepts this agent right now.
//! An admin can revoke an agent's session or pause every agent of the org from the console; a
//! paused org is the one refusal the gateway names (`403 agents_paused`), so doctor can say why
//! every call fails and what to do. Pure outcome function over explicit facts; the probe loads
//! the state file and makes one `GET /v1/grants` with the stored token. It never reads or prints
//! a token value or a response body, only the status and the error slug.

use std::time::{SystemTime, UNIX_EPOCH};

use ls_connector::{AGENTS_PAUSED, State};
use ls_diag::{Check, Outcome};

/// What the gateway answered, or why it was not asked.
enum Answer {
    /// No agent state file: `smith login --agent` was never run here.
    NotLoggedIn,
    /// The stored token is past its expiry; the gateway was not asked.
    Expired,
    /// The gateway could not be reached.
    Unreachable,
    /// HTTP status and error slug (empty on success).
    Http(u16, String),
}

fn outcome(a: &Answer) -> Outcome {
    match a {
        Answer::NotLoggedIn => Outcome::skip("not logged in as an agent"),
        Answer::Expired => Outcome::warn(
            "the agent token has expired",
            "run `smith login --agent` again",
        ),
        Answer::Unreachable => Outcome::warn(
            "the gateway could not be reached",
            "check the gateway URL given at login and the network",
        ),
        Answer::Http(s, _) if (200..300).contains(s) => {
            Outcome::ok("the gateway accepts this agent")
        }
        Answer::Http(403, slug) if slug == AGENTS_PAUSED => Outcome::fail(
            "an admin paused every agent of this organization",
            "ask an organization admin to resume agents (console: Agent Gateway > Sessions)",
        ),
        Answer::Http(401, _) => Outcome::fail(
            "the gateway refused this agent's token (its session was revoked or the token is no \
             longer valid)",
            "run `smith login --agent` again; if it keeps failing, ask an admin whether this agent \
             was revoked",
        ),
        Answer::Http(s, _) => Outcome::warn(
            &format!("the gateway answered {s}"),
            "run `smith grants` for details",
        ),
    }
}

fn probe() -> Outcome {
    let Ok(state) = State::load() else {
        return outcome(&Answer::NotLoggedIn);
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if state.expires_at() <= now {
        return outcome(&Answer::Expired);
    }
    let answer = match ls_connector::gateway_access(&state) {
        Ok((status, slug)) => Answer::Http(status, slug),
        Err(_) => Answer::Unreachable,
    };
    outcome(&answer)
}

inventory::submit! { Check { id: "agent.access", run: probe } }

#[cfg(test)]
mod tests {
    use super::*;
    use ls_diag::Status;

    #[test]
    fn agent_access_branches() {
        assert_eq!(outcome(&Answer::NotLoggedIn).status, Status::Skip);
        assert_eq!(outcome(&Answer::Expired).status, Status::Warn);
        assert_eq!(outcome(&Answer::Unreachable).status, Status::Warn);
        assert_eq!(
            outcome(&Answer::Http(200, String::new())).status,
            Status::Ok
        );

        let paused = outcome(&Answer::Http(403, AGENTS_PAUSED.into()));
        assert_eq!(paused.status, Status::Fail);
        assert!(paused.summary.contains("paused"));
        assert!(paused.remediation.unwrap().contains("resume agents"));

        let revoked = outcome(&Answer::Http(401, "unauthenticated".into()));
        assert_eq!(revoked.status, Status::Fail);
        assert!(!revoked.summary.contains("paused"));

        // Another 403 (not granted) is not reported as a pause.
        let other = outcome(&Answer::Http(403, "denied".into()));
        assert_eq!(other.status, Status::Warn);
        assert!(!other.summary.contains("paused"));
    }
}

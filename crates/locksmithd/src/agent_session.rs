//! `AgentSessionStart` handling, split out of `main.rs` (move-only).

use super::*;

/// Self-reported `agent`/`model` (M10d): 1..=64 printable ASCII characters.
fn valid_report(v: &str) -> bool {
    (1..=64).contains(&v.len()) && v.bytes().all(|b| (0x20..=0x7e).contains(&b))
}

/// `AgentSessionStart` (M10b D1, D4): a lease without the passphrase, only on an unlocked vault
/// and only when the request fits the agent policy exactly, rooted at the agent process that
/// launched the MCP server (`caller`). Grants, replacements and refusals are audited.
#[allow(clippy::too_many_arguments)]
pub(crate) fn agent_session_start(
    st: &mut State,
    caller: ProcId,
    actor: &Actor,
    project: String,
    env: String,
    scopes: Vec<String>,
    ttl_secs: u64,
    command: String,
    binding: Option<Vec<u8>>,
    report: Option<SelfReport>,
) -> Response {
    let t = now();
    if ttl_secs == 0 || scopes.is_empty() || scopes.iter().any(|s| !SCOPES.contains(&s.as_str())) {
        return err(
            ErrorCode::BadRequest,
            "ttl must be > 0 and scopes a non-empty list of 'run', 'git', 'http', 'db', 'aws'",
        );
    }
    if let Some(r) = &report
        && [&r.agent, &r.model]
            .into_iter()
            .flatten()
            .any(|v| !valid_report(v))
    {
        return err(
            ErrorCode::BadRequest,
            "agent and model must be at most 64 printable ASCII characters",
        );
    }
    if st.vault.is_none() {
        return err(
            ErrorCode::Locked,
            "vault is locked; the human must unlock it before an agent can start a session",
        );
    }
    let target = format!("{project}/{env}");
    // D4: root at the agent that launched the MCP server, as the kernel reports it.
    let root = match ls_broker::agent_root(caller, own_uid()) {
        Ok(r) => r,
        Err(why) => {
            let _ = st.audit(rec(
                actor,
                "BLOCKED",
                Some(target),
                &format!("agent_root: {why}"),
                "DENY",
                None,
            ));
            return err(
                ErrorCode::Denied,
                format!("agent_root: {why}; ask the human to start this session"),
            );
        }
    };
    // No nesting. The one exception: this agent's own earlier agent-started lease is replaced.
    let mut replaced = None;
    for p in [root, caller] {
        if let Some(l) = st.leases.find(p, t).filter(|l| l.info(t).state == "active") {
            if !(l.root == root && l.agent) {
                return err(
                    ErrorCode::Denied,
                    format!("already inside session {}; sessions cannot be nested", l.id),
                );
            }
            replaced = Some(l.id.clone());
        }
    }
    let inject = match &st.agent_policy {
        Some(Ok(p)) => p.inject(&project),
        _ => Vec::new(),
    };
    let fit = match &st.agent_policy {
        Some(Ok(p)) => p.check(&project, &env, &scopes, ttl_secs),
        Some(Err(e)) => Err(e.clone()),
        None => Err("no agent policy loaded".into()),
    };
    if let Err(why) = fit {
        let _ = st.audit(rec(
            actor,
            "BLOCKED",
            Some(target),
            &format!("agent_policy: {why}"),
            "DENY",
            None,
        ));
        return err(
            ErrorCode::Denied,
            format!("agent_policy: {why}; ask the human to start this session"),
        );
    }
    let origin = ls_broker::source::detect(root.pid, None);
    let mut rule = format!(
        "agent_policy {}; root pid {} ({}); source {}",
        scopes.join(","),
        root.pid,
        ls_platform::proc::exe_name(root.pid).unwrap_or_else(|| "?".into()),
        kind_str(origin.0.kind)
    );
    if let Some(r) = &report {
        // As the agent reported them (validated printable ASCII); never trusted.
        rule.push_str(&format!(
            "; reported agent={:?} model={:?}",
            r.agent.as_deref().unwrap_or(""),
            r.model.as_deref().unwrap_or("")
        ));
    }
    // Revokes `replaced` (same root) before the new lease exists.
    let l = st
        .leases
        .start(root, ttl_secs, project, env, scopes, command, t);
    let (id, expires_at) = (l.id.clone(), l.expires_at);
    st.leases.pin(&id, binding);
    st.leases.mark_agent(&id, inject);
    st.leases.describe(&id, origin, report);
    if let Some(old) = replaced {
        let _ = st.audit(rec(
            actor,
            "REVOKE",
            Some(old.clone()),
            &format!("replaced by agent session {id}"),
            "ALLOW",
            Some(old),
        ));
    }
    if let Err(e) = st.audit(rec(
        actor,
        "SESSION_START",
        Some(target),
        &rule,
        "ALLOW",
        Some(id.clone()),
    )) {
        st.leases.revoke(Some(&id), t);
        return err(ErrorCode::Internal, e);
    }
    Response::Session { id, expires_at }
}

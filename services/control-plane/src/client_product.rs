//! Which product an agent runs in, from what its client said about itself: the MCP
//! `clientInfo.name`, looked up in an index of MCP clients, or, before its first MCP session, the
//! name it registered with (RFC 7591 `client_name`).
//!
//! `mcp_clients.json` maps a `clientInfo.name` to the product's title. It is a snapshot of the
//! open index `mcp-client-capabilities` 0.0.14 (Apify, Apache-2.0,
//! <https://github.com/apify/mcp-client-capabilities>), titles only. To refresh it, take
//! `src/mcp_client_capabilities/mcp-clients.json` of a newer release and keep each key with its
//! `title`, keys sorted.

use std::collections::BTreeMap;
use std::sync::LazyLock;

static INDEX: LazyLock<BTreeMap<String, String>> = LazyLock::new(|| {
    // The file is part of the build: a broken one is caught by `the_index_is_read` below.
    serde_json::from_str(include_str!("mcp_clients.json")).unwrap_or_default()
});

/// A product and the kit logo for it (`@locksmith-hq/ui/agent-logo`), when the kit has one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientProduct {
    pub product: String,
    pub logo: Option<&'static str>,
}

/// Matched against the client's name and product, lowercased, in order; the first hit names the
/// logo.
const LOGOS: [(&[&str], &str); 9] = [
    (&["claude"], "claude"),
    (&["cursor"], "cursor"),
    (&["codex", "openai", "chatgpt"], "openai"),
    (&["gemini"], "gemini"),
    (
        &[
            "copilot",
            "visual studio code",
            "visual-studio-code",
            "visual studio-code",
            "visual-studio code",
        ],
        "copilot",
    ),
    (&["windsurf", "codeium"], "windsurf"),
    (&["cline"], "cline"),
    (&["opencode"], "opencode"),
    (&["kiro"], "kiro"),
];

/// Names a client registers with that the index does not key: "Claude Code (locksmith)" is
/// Claude Code. The first prefix that ends at a word boundary wins.
const REGISTERED: [(&str, &str); 6] = [
    ("claude code", "Claude Code"),
    ("claude", "Claude"),
    ("cursor", "Cursor"),
    ("codex", "OpenAI Codex"),
    ("gemini", "Gemini CLI"),
    ("mastra", "Mastra"),
];

/// Whether `name` starts with `prefix` (ASCII case ignored) and the prefix ends at a word
/// boundary.
fn starts_with_word(name: &str, prefix: &str) -> bool {
    let Some(head) = name.get(..prefix.len()) else {
        return false;
    };
    head.eq_ignore_ascii_case(prefix)
        && !name[prefix.len()..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
}

pub fn client_product(
    mcp_name: Option<&str>,
    registered_name: Option<&str>,
) -> Option<ClientProduct> {
    let mcp_name = mcp_name.filter(|n| !n.is_empty());
    let registered_name = registered_name.filter(|n| !n.is_empty());
    let product = match (mcp_name, registered_name) {
        (Some(name), _) => match INDEX.get(name) {
            Some(title) => title.clone(),
            None if name.to_ascii_lowercase().contains("mastra") => "Mastra".to_owned(),
            None => name.to_owned(),
        },
        (None, Some(name)) => REGISTERED
            .iter()
            .find(|(prefix, _)| starts_with_word(name, prefix))
            .map_or_else(|| name.to_owned(), |(_, product)| (*product).to_owned()),
        (None, None) => return None,
    };
    let hay = format!("{} {product}", mcp_name.unwrap_or_default()).to_ascii_lowercase();
    let logo = LOGOS
        .iter()
        .find(|(words, _)| words.iter().any(|w| hay.contains(w)))
        .map(|(_, logo)| *logo);
    Some(ClientProduct { product, logo })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(
        mcp: Option<&str>,
        registered: Option<&str>,
    ) -> Option<(String, Option<&'static str>)> {
        client_product(mcp, registered).map(|p| (p.product, p.logo))
    }

    #[test]
    fn the_index_is_read() {
        assert!(INDEX.len() >= 40);
        assert_eq!(
            INDEX.get("claude-code").map(String::as_str),
            Some("Claude Code")
        );
    }

    #[test]
    fn an_mcp_client_name_is_looked_up_in_the_index_and_else_stands_for_itself() {
        assert_eq!(
            found(Some("claude-code"), None),
            Some(("Claude Code".to_owned(), Some("claude")))
        );
        assert_eq!(
            found(Some("cursor-vscode"), Some("ignored")),
            Some(("Cursor".to_owned(), Some("cursor")))
        );
        assert_eq!(
            found(Some("codex-mcp-client"), None),
            Some(("OpenAI Codex".to_owned(), Some("openai")))
        );
        assert_eq!(
            found(Some("my-mastra-app"), None),
            Some(("Mastra".to_owned(), None))
        );
        assert_eq!(
            found(Some("homegrown"), None),
            Some(("homegrown".to_owned(), None))
        );
    }

    #[test]
    fn a_registered_name_is_matched_by_its_first_words() {
        assert_eq!(
            found(None, Some("Claude Code (locksmith)")),
            Some(("Claude Code".to_owned(), Some("claude")))
        );
        assert_eq!(
            found(None, Some("claude desktop")),
            Some(("Claude".to_owned(), Some("claude")))
        );
        assert_eq!(
            found(None, Some("Cursor 2")),
            Some(("Cursor".to_owned(), Some("cursor")))
        );
        // Not at a word boundary: the name stands for itself (and still gets the logo it names).
        assert_eq!(
            found(None, Some("Cursory")),
            Some(("Cursory".to_owned(), Some("cursor")))
        );
        assert_eq!(
            found(None, Some("Ünïcode")),
            Some(("Ünïcode".to_owned(), None))
        );
        assert_eq!(found(None, None), None);
        assert_eq!(found(Some(""), Some("")), None);
    }
}

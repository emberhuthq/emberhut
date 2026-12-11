//! Plain words for people outside the owner's own team: what an agent says in its channels, and
//! what an external approver is shown, name what a step does, never how the server does it.
//!
//! [`inner_detail`] finds the first of the server's own details in a text: a file path on a
//! machine (`/home/…`, `~/…`, `C:\…`), a command line (`git push …`, `ssh …`, `a && b`), or
//! a hash (eight or more hex digits, letters and digits both). A text with none is plain.

use std::sync::LazyLock;

use regex::Regex;

/// A detail of the server's own that a plain text doesn't carry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InnerDetail {
    /// A file path on a machine.
    Path,
    /// A command line.
    Command,
    /// A hash.
    Hash,
}

impl InnerDetail {
    /// It, in words: "a file path", "a command", "a hash".
    #[must_use]
    pub const fn describe(self) -> &'static str {
        match self {
            Self::Path => "a file path",
            Self::Command => "a command",
            Self::Hash => "a hash",
        }
    }
}

/// The first of the server's own details in `text`, or none for plain words.
#[must_use]
pub fn inner_detail(text: &str) -> Option<InnerDetail> {
    static PATH: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(
            r#"(?:^|[\s"'`(=:,\[])(?:~/|/(?:home|Users|root|tmp|var|etc|opt|srv|usr|mnt|private|Volumes|data|workspace|app)/|[A-Za-z]:\\)"#,
        )
        .ok()
    });
    // A command word at the start of a line or of a code span, then an argument.
    static COMMAND: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(
            r"(?m)(?:^|`)\s*(?:\$\s+)?(?:sudo\s+)?(?:ssh|scp|rsync|curl|wget|git|gh|docker|docker-compose|kubectl|cd|bash|sh|zsh|npm|npx|pnpm|yarn|cargo|dotnet|python3?|rm|cp|mv|chmod|chown|systemctl|journalctl|psql|mysql|sqlite3|grep|sed|awk|jq|ls|mkdir|pkill)\s+\S",
        )
        .ok()
    });
    // Shell joins and substitutions that only a command line has.
    static SHELL: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(r"\S\s*&&\s*\S|\$\(|\$\{[A-Za-z_]|\d>&\d|\|\s*(?:grep|head|tail|jq|sed|awk|xargs|tee|sh|bash)\b").ok()
    });
    static HEX: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)\b[0-9a-f]{8,}\b").ok());
    let found = |re: &LazyLock<Option<Regex>>| re.as_ref().is_some_and(|re| re.is_match(text));
    if found(&PATH) {
        return Some(InnerDetail::Path);
    }
    if found(&COMMAND) || found(&SHELL) {
        return Some(InnerDetail::Command);
    }
    let hash = HEX.as_ref().is_some_and(|re| {
        re.find_iter(text).any(|m| {
            let word = m.as_str();
            word.bytes().any(|b| b.is_ascii_digit())
                && word.bytes().any(|b| b.is_ascii_alphabetic())
        })
    });
    hash.then_some(InnerDetail::Hash)
}

/// Whether `text` is plain words: none of the server's own details ([`inner_detail`]).
#[must_use]
pub fn is_plain(text: &str) -> bool {
    inner_detail(text).is_none()
}

#[cfg(test)]
mod tests {
    use super::{InnerDetail, inner_detail, is_plain};

    #[test]
    fn plain_words_pass() {
        for text in [
            "Redeploy the staging site",
            "Merged the tags fix into staging; the preview is up at https://cc.staging.example.com/tasks/12.",
            "Done: 3 cards moved, 2 left for tomorrow at 10:30.",
            "The build is green on example/web, PR 42.",
            "Ship 2 changes the team asked for",
            "Cat photos are in the deck.",
            "make sure the export is ready",
            "source: the team's notes",
        ] {
            assert!(is_plain(text), "{text}");
        }
    }

    #[test]
    fn server_paths_are_found() {
        for text in [
            "deploy to /home/someone/live/data/work/T-1/platform",
            "the file is at ~/work/notes.md",
            "saved in \"/tmp/out.png\"",
            "path=/Users/example/x",
            r"C:\Users\me\file.txt",
            "under /data/work/T-12",
        ] {
            assert_eq!(inner_detail(text), Some(InnerDetail::Path), "{text}");
        }
    }

    #[test]
    fn command_lines_are_found() {
        for text in [
            "git push origin staging",
            "I ran `curl -X POST https://api.example.com/deploy`",
            "$ ssh deploy@host docker load",
            "cd platform && npm run build",
            "TOKEN=$(cat key)",
            "Run:\nsudo systemctl restart app",
            "logs 2>&1 | tail",
        ] {
            assert_eq!(inner_detail(text), Some(InnerDetail::Command), "{text}");
        }
    }

    #[test]
    fn hashes_are_found() {
        for text in [
            "commit 3f2a1b9c is live",
            "sha256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
            "Payload hash: ABCDEF0123456789",
        ] {
            assert_eq!(inner_detail(text), Some(InnerDetail::Hash), "{text}");
        }
        // Numbers alone and words alone are no hash.
        assert!(is_plain("Order 20261201 is ready"));
        assert!(is_plain("A deadbeefcafe moment"));
    }
}

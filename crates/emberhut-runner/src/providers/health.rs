//! What the runner last found out about its agent programs and logins: whether each program is
//! installed and its version (`<program> --version`, asked at start, every 10 minutes and when
//! a list is asked for and the answer is over 5 minutes old), and whether each account's login
//! works (from the accounts' own usage look, never a separate one).
//!
//! A version is asked with nothing to read on stdin, the runner's logins and tokens taken out
//! of its environment, and 5 seconds to answer; the program ends with it.

use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::Duration;

use emberhut_core::providers::{AuthState, RuntimeHealth};
use jiff::Timestamp;
use regex::Regex;

use crate::accounts::{Account, NOT_LOGGED_IN, Use, WRONG};

/// How long a program has to say its version.
pub const ANSWER_WITHIN: Duration = Duration::from_secs(5);
/// How old a look may be before a list asked for starts another.
pub const STALE_AFTER: Duration = Duration::from_mins(5);

static VERSION: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"\d+\.\d+\.\d+").ok());

/// The first `x.y.z` in a program's answer.
#[must_use]
pub fn parse_version(text: &str) -> Option<String> {
    VERSION
        .as_ref()
        .and_then(|re| re.find(text))
        .map(|m| m.as_str().to_owned())
}

/// What one program said when last asked.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProgramHealth {
    /// Whether it is there to start.
    pub installed: bool,
    /// Its version.
    pub version: Option<String>,
    /// What went wrong, in words.
    pub error: Option<String>,
    /// When it was asked.
    pub checked_at: Option<Timestamp>,
}

/// Variables the runner never hands a program it only asks for its version: the login and
/// provider ones every session on another account loses too, the sessions' MCP token, and any
/// that looks like a token, key, secret or password.
fn scrubbed(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    crate::accounts::login::SCRUBBED.contains(&name)
        || name == "EMBERHUT_MCP_TOKEN"
        || ["TOKEN", "API_KEY", "SECRET", "PASSWORD"]
            .iter()
            .any(|w| upper.contains(w))
}

/// Asks `command --version`.
pub async fn version_of(command: &Path) -> ProgramHealth {
    let mut cmd = tokio::process::Command::new(command);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for (k, _) in std::env::vars_os() {
        if k.to_str().is_none_or(scrubbed) {
            cmd.env_remove(k);
        }
    }
    let checked_at = Some(Timestamp::now());
    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let installed = e.kind() != std::io::ErrorKind::NotFound;
            return ProgramHealth {
                installed,
                version: None,
                error: Some(if installed {
                    format!("cannot start {}: {e}", command.display())
                } else {
                    format!("{} isn't installed", command.display())
                }),
                checked_at,
            };
        }
    };
    let answer = tokio::time::timeout(ANSWER_WITHIN, child.wait_with_output()).await;
    let (version, error) = match answer {
        Err(_) => (
            None,
            Some(format!(
                "{} --version didn't answer in {} s",
                command.display(),
                ANSWER_WITHIN.as_secs()
            )),
        ),
        Ok(Err(e)) => (None, Some(format!("{} --version: {e}", command.display()))),
        Ok(Ok(out)) => {
            let said = parse_version(&String::from_utf8_lossy(&out.stdout))
                .or_else(|| parse_version(&String::from_utf8_lossy(&out.stderr)));
            let error = if !out.status.success() {
                Some(format!("{} --version: {}", command.display(), out.status))
            } else if said.is_none() {
                Some(format!("{} --version said no version", command.display()))
            } else {
                None
            };
            (said, error)
        }
    };
    ProgramHealth {
        installed: true,
        version,
        error,
        checked_at,
    }
}

/// Whether an account's login works, from its usage look: signed in with a plan, not signed in
/// (with why), or not known. A turned-off account isn't looked at.
#[must_use]
pub fn auth_of(account: &Account, used: Option<&Use>, logged_in: bool) -> AuthState {
    if !account.is_enabled() {
        return AuthState::Unknown;
    }
    let error = used.and_then(|u| u.error.as_deref());
    if !logged_in {
        return AuthState::Unauthenticated(Some(NOT_LOGGED_IN.to_owned()));
    }
    if let Some(e) = error.filter(|e| *e == NOT_LOGGED_IN || e.starts_with(WRONG)) {
        return AuthState::Unauthenticated(Some(e.to_owned()));
    }
    match used.and_then(|u| u.plan.clone()) {
        Some(plan) if error.is_none() => AuthState::Authenticated(Some(plan)),
        _ => AuthState::Unknown,
    }
}

/// The health of an instance run by a program that said `program`, with its login's state.
#[must_use]
pub fn runtime(program: Option<&ProgramHealth>, auth: AuthState) -> RuntimeHealth {
    let p = program.cloned().unwrap_or_default();
    RuntimeHealth {
        installed: p.installed,
        version: p.version,
        auth,
        checked_at: p.checked_at,
        error: p.error,
    }
}

/// The programs' last answers. Asking is off for a runner told not to look (a test's), so it
/// never starts a process then.
#[derive(Debug, Default)]
pub struct Health {
    on: bool,
    claude: Mutex<Option<ProgramHealth>>,
    acp: Mutex<Option<ProgramHealth>>,
    asking: AtomicBool,
}

impl Health {
    /// Health that asks the programs (`on`), or never does.
    #[must_use]
    pub fn new(on: bool) -> Self {
        Self {
            on,
            ..Self::default()
        }
    }

    /// What Claude Code last said.
    #[must_use]
    pub fn claude(&self) -> Option<ProgramHealth> {
        self.claude
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// What the ACP agent last said.
    #[must_use]
    pub fn acp(&self) -> Option<ProgramHealth> {
        self.acp
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Whether it asks, and the last answer is missing or over [`STALE_AFTER`] old.
    #[must_use]
    pub fn stale(&self) -> bool {
        let old = |p: Option<ProgramHealth>| {
            p.and_then(|p| p.checked_at).is_none_or(|t| {
                Timestamp::now().duration_since(t)
                    > jiff::SignedDuration::try_from(STALE_AFTER).unwrap_or_default()
            })
        };
        self.on && old(self.claude())
    }

    /// Asks Claude Code (`claude`) and the ACP agent (`acp`, when there is one) for their
    /// versions, side by side. Does nothing when asking is off or another ask is under way.
    pub async fn check(&self, claude: &Path, acp: Option<&Path>) {
        if !self.on || self.asking.swap(true, Ordering::AcqRel) {
            return;
        }
        let acp_answer = async {
            match acp {
                Some(c) => Some(version_of(c).await),
                None => None,
            }
        };
        let (c, a) = tokio::join!(version_of(claude), acp_answer);
        *self.claude.lock().unwrap_or_else(PoisonError::into_inner) = Some(c);
        *self.acp.lock().unwrap_or_else(PoisonError::into_inner) = a;
        self.asking.store(false, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_is_the_first_dotted_triple() {
        assert_eq!(
            parse_version("2.1.341 (Claude Code)").as_deref(),
            Some("2.1.341")
        );
        assert_eq!(
            parse_version("agy version v1.5.22\n").as_deref(),
            Some("1.5.22")
        );
        assert_eq!(parse_version("no version here 1.2"), None);
    }

    #[test]
    fn tokens_and_logins_stay_out_of_a_version_ask() {
        for k in [
            "ANTHROPIC_API_KEY",
            "CLAUDE_CODE_OAUTH_TOKEN",
            "EMBERHUT_MCP_TOKEN",
            "GITHUB_TOKEN",
            "SOME_SECRET",
        ] {
            assert!(scrubbed(k), "{k}");
        }
        assert!(!scrubbed("PATH") && !scrubbed("HOME"));
    }

    #[test]
    fn a_login_reads_from_the_usage_look() {
        let a = Account {
            id: "dev1".to_owned(),
            name: "Dev 1".to_owned(),
            ..Account::default()
        };
        let used = Use {
            id: "dev1".to_owned(),
            plan: Some("max".to_owned()),
            ..Use::default()
        };
        assert_eq!(
            auth_of(&a, Some(&used), true),
            AuthState::Authenticated(Some("max".to_owned()))
        );
        assert_eq!(auth_of(&a, None, true), AuthState::Unknown);
        assert_eq!(auth_of(&a, Some(&used), false).word(), "unauthenticated");
        let wrong = Use {
            error: Some(format!("{WRONG}: x, not y")),
            ..used.clone()
        };
        assert_eq!(auth_of(&a, Some(&wrong), true).word(), "unauthenticated");
        let off = Account {
            enabled: Some(false),
            ..a
        };
        assert_eq!(auth_of(&off, Some(&used), false), AuthState::Unknown);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_program_is_asked_its_version_and_a_missing_one_is_not_installed() {
        let d = tempfile::tempdir().unwrap();
        let fake = d.path().join("agent");
        std::fs::write(
            &fake,
            "#!/bin/sh\nread -r line && echo stdin-was-open\necho \"2.1.341 (Claude Code)\"\n",
        )
        .unwrap();
        std::fs::set_permissions(
            &fake,
            <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o755),
        )
        .unwrap();
        let h = version_of(&fake).await;
        assert!(h.installed && h.error.is_none(), "{h:?}");
        assert_eq!(h.version.as_deref(), Some("2.1.341"));
        let gone = version_of(&d.path().join("missing")).await;
        assert!(!gone.installed && gone.version.is_none() && gone.error.is_some());

        let health = Health::new(true);
        assert!(health.stale());
        health.check(&fake, None).await;
        assert!(!health.stale());
        assert_eq!(health.claude().unwrap().version.as_deref(), Some("2.1.341"));
        assert!(health.acp().is_none());
        let off = Health::new(false);
        off.check(&fake, None).await;
        assert!(off.claude().is_none() && !off.stale());
    }
}

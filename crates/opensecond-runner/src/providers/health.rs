//! What the runner last found out about its agent programs and logins: whether each program is
//! installed and its version (`<program> --version`, asked at start, every 10 minutes and when
//! a list is asked for and the answer is over 5 minutes old), and whether each account's login
//! works (from the accounts' own usage look, never a separate one).
//!
//! A version is asked with nothing to read on stdin, the runner's logins and tokens taken out
//! of its environment, and 5 seconds to answer; the program ends with it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::Duration;

use jiff::Timestamp;
use opensecond_core::providers::{
    AuthState, DriverKind, ProviderRecord, RuntimeHealth, SecretStore as _,
};
use regex::Regex;

use super::secrets::FileSecretStore;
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
        || name == "OPENSECOND_MCP_TOKEN"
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

/// Probes a Codex CLI instance: runs `<command> --version` and checks whether
/// `<effective_codex_home>/auth.json` exists (non-empty) or `OPENAI_API_KEY` is configured.
pub async fn probe_codex(
    command: &Path,
    effective_codex_home: &Path,
    has_api_key: bool,
) -> RuntimeHealth {
    let prog = version_of(command).await;
    if !prog.installed {
        return runtime(Some(&prog), AuthState::Unknown);
    }
    let auth_path = effective_codex_home.join("auth.json");
    let has_auth_json = std::fs::metadata(&auth_path).is_ok_and(|m| m.is_file() && m.len() > 0);
    let auth = if has_auth_json || has_api_key {
        AuthState::Authenticated(None)
    } else {
        AuthState::Unauthenticated(Some(format!(
            "missing {} or OPENAI_API_KEY",
            auth_path.display()
        )))
    };
    runtime(Some(&prog), auth)
}

/// Probes an `OpenCode` instance: queries `GET {server_url}/global/health` (with HTTP Basic auth
/// when a server password is configured) or falls back to `<command> --version` for managed local
/// `opencode serve` instances.
pub async fn probe_opencode(
    command: &Path,
    server_url: Option<&str>,
    server_password: Option<&str>,
) -> RuntimeHealth {
    if let Some(raw_url) = server_url.map(str::trim).filter(|u| !u.is_empty()) {
        let checked_at = Some(Timestamp::now());
        let http = match crate::client::client() {
            Ok(c) => c,
            Err(e) => {
                return RuntimeHealth {
                    installed: false,
                    version: None,
                    auth: AuthState::Unknown,
                    checked_at,
                    error: Some(format!("HTTP client setup failed: {e}")),
                };
            }
        };
        let url = format!("{}/global/health", raw_url.trim_end_matches('/'));
        let mut req = http.get(&url).timeout(ANSWER_WITHIN);
        if let Some(pw) = server_password.filter(|s| !s.is_empty()) {
            req = req.basic_auth("opencode", Some(pw));
        }
        return match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                let body = resp.json::<serde_json::Value>().await.ok();
                let healthy = body
                    .as_ref()
                    .and_then(|v| v.get("healthy"))
                    .and_then(serde_json::Value::as_bool)
                    .unwrap_or(true);
                let version = body
                    .as_ref()
                    .and_then(|v| v.get("version"))
                    .and_then(serde_json::Value::as_str)
                    .and_then(|s| {
                        parse_version(s).or_else(|| (!s.is_empty()).then(|| s.to_owned()))
                    });
                RuntimeHealth {
                    installed: true,
                    version,
                    auth: AuthState::Authenticated(None),
                    checked_at,
                    error: (!healthy).then(|| "OpenCode server reported unhealthy".to_owned()),
                }
            }
            Ok(resp)
                if resp.status() == reqwest::StatusCode::UNAUTHORIZED
                    || resp.status() == reqwest::StatusCode::FORBIDDEN =>
            {
                let msg = format!(
                    "OpenCode /global/health rejected credentials ({})",
                    resp.status()
                );
                RuntimeHealth {
                    installed: true,
                    version: None,
                    auth: AuthState::Unauthenticated(Some(msg.clone())),
                    checked_at,
                    error: Some(msg),
                }
            }
            Ok(resp) => RuntimeHealth {
                installed: true,
                version: None,
                auth: AuthState::Unknown,
                checked_at,
                error: Some(format!(
                    "OpenCode /global/health returned {}",
                    resp.status()
                )),
            },
            Err(e) => RuntimeHealth {
                installed: false,
                version: None,
                auth: AuthState::Unknown,
                checked_at,
                error: Some(format!("cannot reach OpenCode server {url}: {e}")),
            },
        };
    }
    let prog = version_of(command).await;
    runtime(Some(&prog), AuthState::Unknown)
}

/// The programs' last answers. Asking is off for a runner told not to look (a test's), so it
/// never starts a process then.
#[derive(Debug, Default)]
pub struct Health {
    on: bool,
    claude: Mutex<Option<ProgramHealth>>,
    acp: Mutex<Option<ProgramHealth>>,
    codex: Mutex<Option<ProgramHealth>>,
    opencode: Mutex<Option<ProgramHealth>>,
    instances: Mutex<HashMap<String, RuntimeHealth>>,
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

    /// What the default Codex CLI last said.
    #[must_use]
    pub fn codex(&self) -> Option<ProgramHealth> {
        self.codex
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// What the default `OpenCode` CLI last said.
    #[must_use]
    pub fn opencode(&self) -> Option<ProgramHealth> {
        self.opencode
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// What a specific provider instance last reported, when probed per instance.
    #[must_use]
    pub fn instance_health(&self, id: &str) -> Option<RuntimeHealth> {
        self.instances
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(id)
            .cloned()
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

    /// Probes default programs plus per-instance health for Codex, `OpenCode`, and custom ACP
    /// providers.
    pub async fn check_all(
        &self,
        claude: &Path,
        acp: Option<&Path>,
        user_home: &Path,
        records: &[ProviderRecord],
        secrets: Option<&FileSecretStore>,
    ) {
        if !self.on || self.asking.swap(true, Ordering::AcqRel) {
            return;
        }
        let env = |key: &str| std::env::var(key).ok();
        let resolve = |raw: Option<&str>, fallback: &str| -> PathBuf {
            let candidate = raw.unwrap_or(fallback);
            crate::config::resolve_command(candidate, user_home, &env)
        };
        let codex_cmd = records
            .iter()
            .find(|r| r.driver == DriverKind::Codex && r.enabled)
            .and_then(|r| r.command.as_deref());
        let oc_cmd = records
            .iter()
            .find(|r| r.driver == DriverKind::OpenCode && r.enabled)
            .and_then(|r| r.command.as_deref());

        let acp_fut = async {
            match acp {
                Some(c) => Some(version_of(c).await),
                None => None,
            }
        };
        let codex_path = resolve(codex_cmd, "codex");
        let oc_path = resolve(oc_cmd, "opencode");
        let codex_fut = version_of(&codex_path);
        let oc_fut = version_of(&oc_path);
        let (c, a, cdx, oc) = tokio::join!(version_of(claude), acp_fut, codex_fut, oc_fut);
        *self.claude.lock().unwrap_or_else(PoisonError::into_inner) = Some(c);
        *self.acp.lock().unwrap_or_else(PoisonError::into_inner) = a;
        *self.codex.lock().unwrap_or_else(PoisonError::into_inner) = Some(cdx);
        *self.opencode.lock().unwrap_or_else(PoisonError::into_inner) = Some(oc);

        let mut per_instance = HashMap::new();
        for rec in records {
            match rec.driver {
                DriverKind::Codex => {
                    let cmd = resolve(rec.command.as_deref(), "codex");
                    let home = rec
                        .shadow_home
                        .as_deref()
                        .or(rec.codex_home.as_deref())
                        .map_or_else(
                            || user_home.join(".codex"),
                            |p| crate::config::untilde(p, user_home),
                        );
                    let has_key = rec.env.iter().any(|e| {
                        e.name == "OPENAI_API_KEY"
                            && (e.value.as_deref().is_some_and(|v| !v.is_empty())
                                || e.secret.as_deref().is_some_and(|k| {
                                    secrets.is_some_and(|s| s.get(k).ok().flatten().is_some())
                                }))
                    });
                    per_instance.insert(
                        rec.id.as_str().to_owned(),
                        probe_codex(&cmd, &home, has_key).await,
                    );
                }
                DriverKind::OpenCode => {
                    let cmd = resolve(rec.command.as_deref(), "opencode");
                    let pw = rec
                        .server_password_key
                        .as_deref()
                        .and_then(|k| secrets.and_then(|s| s.get(k).ok().flatten()));
                    per_instance.insert(
                        rec.id.as_str().to_owned(),
                        probe_opencode(&cmd, rec.server_url.as_deref(), pw.as_deref()).await,
                    );
                }
                DriverKind::Acp if rec.command.is_some() => {
                    let cmd = resolve(rec.command.as_deref(), "agy");
                    let prog = version_of(&cmd).await;
                    per_instance.insert(
                        rec.id.as_str().to_owned(),
                        runtime(Some(&prog), AuthState::Unknown),
                    );
                }
                _ => {}
            }
        }
        *self
            .instances
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = per_instance;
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
            "OPENSECOND_MCP_TOKEN",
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

    #[cfg(unix)]
    #[tokio::test]
    async fn probes_codex_auth_and_opencode_health() {
        use std::os::unix::fs::PermissionsExt as _;

        async fn oc_handler(req: axum::extract::Request) -> axum::response::Response {
            let authed = req
                .headers()
                .get(axum::http::header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                == Some("Basic b3BlbmNvZGU6c2VjcmV0");
            if !authed {
                return axum::response::IntoResponse::into_response(
                    axum::http::StatusCode::UNAUTHORIZED,
                );
            }
            axum::response::IntoResponse::into_response((
                axum::http::StatusCode::OK,
                axum::Json(serde_json::json!({ "healthy": true, "version": "1.4.2" })),
            ))
        }

        let d = tempfile::tempdir().unwrap();
        let fake_codex = d.path().join("codex");
        std::fs::write(&fake_codex, "#!/bin/sh\necho 'codex-cli 0.99.1'\n").unwrap();
        std::fs::set_permissions(&fake_codex, std::fs::Permissions::from_mode(0o755)).unwrap();

        let codex_home = d.path().join("codex-home");
        std::fs::create_dir_all(&codex_home).unwrap();
        let missing_auth = probe_codex(&fake_codex, &codex_home, false).await;
        assert!(missing_auth.installed);
        assert_eq!(missing_auth.version.as_deref(), Some("0.99.1"));
        assert_eq!(missing_auth.auth.word(), "unauthenticated");

        let api_key_auth = probe_codex(&fake_codex, &codex_home, true).await;
        assert_eq!(api_key_auth.auth.word(), "authenticated");

        std::fs::write(codex_home.join("auth.json"), "{\"token\":\"ok\"}").unwrap();
        let json_auth = probe_codex(&fake_codex, &codex_home, false).await;
        assert_eq!(json_auth.auth.word(), "authenticated");

        let app = axum::Router::new().fallback(oc_handler);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            drop(axum::serve(listener, app).await);
        });
        let url = format!("http://{addr}");

        let bad_pw = probe_opencode(Path::new("opencode"), Some(&url), Some("wrong")).await;
        assert!(bad_pw.installed);
        assert_eq!(bad_pw.auth.word(), "unauthenticated");

        let good_pw = probe_opencode(Path::new("opencode"), Some(&url), Some("secret")).await;
        assert!(good_pw.installed);
        assert_eq!(good_pw.version.as_deref(), Some("1.4.2"));
        assert_eq!(good_pw.auth.word(), "authenticated");

        task.abort();
    }
}

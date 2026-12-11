//! Cross-platform detection and read-only authentication probing for the Claude Code CLI.
//!
//! Resolution follows the host environment order used by desktop coding tools: explicit override
//! path (when path-qualified), current `PATH`, Unix login-shell `PATH` (plus macOS `launchctl`),
//! and well-known install locations (`~/.local/bin`, `~/.claude/local`, Homebrew, npm/pnpm/Volta/
//! Bun/Mise/NVM/WinGet). Subprocess probes enforce strict timeouts, strip `ANTHROPIC_*` API key
//! overrides so they inspect the CLI's own subscription login, and support `CLAUDE_CONFIG_DIR`
//! for multi-account isolation.

use std::ffi::OsString;
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::future::BoxFuture;
use opensecond_api::agent_provider::{ClaudeCliState, ClaudeCliStatus};
use serde_json::Value;

/// Marker wrapping the `PATH` printed by a Unix login shell so noisy startup banners are ignored.
#[cfg(any(unix, test))]
const PATH_START_MARKER: &str = "__EH_CLAUDE_PATH_START__";
#[cfg(any(unix, test))]
const PATH_END_MARKER: &str = "__EH_CLAUDE_PATH_END__";

/// Upper bound for probing a Unix login shell's `PATH`.
#[cfg(unix)]
const LOGIN_SHELL_TIMEOUT: Duration = Duration::from_secs(3);
/// Upper bound for `claude --version`.
const VERSION_TIMEOUT: Duration = Duration::from_secs(5);
/// Upper bound for `claude auth status`.
const AUTH_STATUS_TIMEOUT: Duration = Duration::from_secs(8);
/// Upper bound for reading `claude` stdout/stderr bytes so runaway output cannot exhaust memory.
const MAX_OUTPUT_BYTES: usize = 256 * 1024;
#[cfg(unix)]
const MAX_OUTPUT_READ: u64 = 256 * 1024;

/// Cached `PATH` captured from the user's Unix login shell (populated once on first non-empty read).
static CACHED_LOGIN_PATH: OnceLock<String> = OnceLock::new();

/// Candidate `claude` probe parameters (optional explicit binary path and `CLAUDE_CONFIG_DIR`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ClaudeProbeRequest {
    /// Explicit binary path or command name to inspect instead of auto-detection.
    pub binary_path: Option<PathBuf>,
    /// Optional `CLAUDE_CONFIG_DIR` directory for isolating multiple Claude accounts.
    pub config_dir: Option<PathBuf>,
}

/// Probes the host's Claude Code CLI installation and authentication state.
pub trait ClaudeCliProbe: fmt::Debug + Send + Sync {
    /// Probes `request`, returning `None` when probing is disabled on this server instance.
    fn probe<'a>(
        &'a self,
        request: &'a ClaudeProbeRequest,
    ) -> BoxFuture<'a, Option<ClaudeCliStatus>>;
}

/// A probe implementation that performs no host inspection (used by default in unit/server tests).
#[derive(Clone, Copy, Debug, Default)]
pub struct NoClaudeProbe;

impl ClaudeCliProbe for NoClaudeProbe {
    fn probe<'a>(&'a self, _: &'a ClaudeProbeRequest) -> BoxFuture<'a, Option<ClaudeCliStatus>> {
        Box::pin(async { None })
    }
}

/// Probes the live `claude` CLI on this machine with bounded timeouts and clean environment isolation.
#[derive(Clone, Debug)]
pub struct SystemClaudeProbe {
    default_command: Option<PathBuf>,
    home: Option<PathBuf>,
    path_override: Option<OsString>,
    probe_login_shell: bool,
}

impl SystemClaudeProbe {
    /// Creates a live host probe using `default_command` (`--agent-command` / `OPENSECOND_AGENT_COMMAND`)
    /// and `home` (`HOME` / `USERPROFILE`).
    #[must_use]
    pub fn new(default_command: Option<PathBuf>, home: Option<PathBuf>) -> Self {
        Self {
            default_command,
            home,
            path_override: None,
            probe_login_shell: true,
        }
    }

    /// Creates an isolated probe for tests with explicit `home` and `path_override` and without
    /// inspecting the host login shell or host `PATH`.
    #[cfg(all(test, unix))]
    #[must_use]
    pub(crate) fn isolated(
        default_command: Option<PathBuf>,
        home: Option<PathBuf>,
        path_override: Option<OsString>,
    ) -> Self {
        Self {
            default_command,
            home,
            path_override,
            probe_login_shell: false,
        }
    }
}

impl ClaudeCliProbe for SystemClaudeProbe {
    fn probe<'a>(
        &'a self,
        request: &'a ClaudeProbeRequest,
    ) -> BoxFuture<'a, Option<ClaudeCliStatus>> {
        Box::pin(async move {
            Some(
                probe_with_env(
                    request,
                    self.default_command.as_deref(),
                    self.home.as_deref(),
                    self.path_override.as_ref(),
                    self.probe_login_shell,
                )
                .await,
            )
        })
    }
}

/// Expands a leading `~`, `~/`, or `~\` against `home`.
#[must_use]
pub fn expand_tilde(raw: &str, home: Option<&Path>) -> PathBuf {
    let trimmed = raw.trim();
    if let Some(home) = home {
        if trimmed == "~" {
            return home.to_path_buf();
        }
        if let Some(rest) = trimmed
            .strip_prefix("~/")
            .or_else(|| trimmed.strip_prefix("~\\"))
        {
            return home.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

/// Whether `program` is a bare `claude` command name with no directory separator.
#[must_use]
pub fn is_bare_claude(program: &Path) -> bool {
    let text = program.to_string_lossy();
    !text.contains('/')
        && !text.contains('\\')
        && (text.eq_ignore_ascii_case("claude") || text.eq_ignore_ascii_case("claude.exe"))
}

/// Resolves the `claude` CLI binary synchronously on this host (used when spawning sessions so bare
/// `"claude"` works even under stripped GUI `PATH`).
#[must_use]
pub fn resolve_claude_binary_sync(explicit: Option<&Path>) -> Option<PathBuf> {
    let home = host_home_dir();
    let env_path = std::env::var_os("PATH");
    resolve_binary_in_env(explicit, None, home.as_deref(), env_path.as_ref(), true).ok()
}

/// Runs the full bounded CLI + auth status probe.
async fn probe_with_env(
    request: &ClaudeProbeRequest,
    default_command: Option<&Path>,
    home: Option<&Path>,
    path_override: Option<&OsString>,
    probe_login_shell: bool,
) -> ClaudeCliStatus {
    let owned_env_path = if path_override.is_none() {
        std::env::var_os("PATH")
    } else {
        None
    };
    let effective_env_path = path_override.or(owned_env_path.as_ref());

    let resolved = match resolve_binary_in_env(
        request.binary_path.as_deref(),
        default_command,
        home,
        effective_env_path,
        probe_login_shell,
    ) {
        Ok(binary) => binary,
        Err(missing_msg) => {
            return ClaudeCliStatus {
                state: ClaudeCliState::NotInstalled,
                binary_path: None,
                version: None,
                logged_in: false,
                auth_method: None,
                subscription: None,
                email: None,
                org_name: None,
                config_dir: resolved_config_dir(request.config_dir.as_deref(), home)
                    .map(|p| p.display().to_string()),
                detail: Some(missing_msg),
            };
        }
    };

    let config_dir = resolved_config_dir(request.config_dir.as_deref(), home);
    let binary_display = resolved.display().to_string();
    let child_path = build_child_path(&resolved, effective_env_path, probe_login_shell);

    let version = probe_version(&resolved, child_path.as_ref()).await;
    let auth = probe_auth(&resolved, config_dir.as_deref(), child_path.as_ref()).await;

    match auth {
        AuthProbeOutcome::Ready(info) => ClaudeCliStatus {
            state: ClaudeCliState::Ready,
            binary_path: Some(binary_display),
            version,
            logged_in: true,
            auth_method: info.auth_method,
            subscription: info.subscription,
            email: info.email,
            org_name: info.org_name,
            config_dir: info
                .config_directory
                .or_else(|| config_dir.map(|p| p.display().to_string())),
            detail: None,
        },
        AuthProbeOutcome::NotLoggedIn(info) => ClaudeCliStatus {
            state: ClaudeCliState::InstalledNotLoggedIn,
            binary_path: Some(binary_display),
            version,
            logged_in: false,
            auth_method: info.auth_method,
            subscription: None,
            email: info.email,
            org_name: info.org_name,
            config_dir: info
                .config_directory
                .or_else(|| config_dir.map(|p| p.display().to_string())),
            detail: Some(
                "Claude Code is installed, but not signed in yet. Sign in with `claude auth login` to use your Claude subscription."
                    .to_owned(),
            ),
        },
        AuthProbeOutcome::Error(message) => ClaudeCliStatus {
            state: ClaudeCliState::Error,
            binary_path: Some(binary_display),
            version,
            logged_in: false,
            auth_method: None,
            subscription: None,
            email: None,
            org_name: None,
            config_dir: config_dir.map(|p| p.display().to_string()),
            detail: Some(message),
        },
    }
}

fn resolved_config_dir(raw: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    let raw = raw?.to_str()?.trim();
    if raw.is_empty() {
        return None;
    }
    Some(expand_tilde(raw, home))
}

/// Resolves the `claude` binary from explicit request override, default server command, `PATH`,
/// well-known install directories, and Unix login shell `PATH`.
fn resolve_binary_in_env(
    explicit: Option<&Path>,
    default_command: Option<&Path>,
    home: Option<&Path>,
    env_path: Option<&OsString>,
    probe_login_shell: bool,
) -> Result<PathBuf, String> {
    let candidate = explicit.or(default_command);
    if let Some(cmd) = candidate {
        let text = cmd.to_string_lossy();
        let trimmed = text.trim();
        if !trimmed.is_empty() && !is_bare_claude(Path::new(trimmed)) {
            let expanded = expand_tilde(trimmed, home);
            if has_path_separator(trimmed) {
                return resolve_explicit_path(&expanded).ok_or_else(|| {
                    format!(
                        "Claude Code CLI was not found at configured path `{}`.",
                        expanded.display()
                    )
                });
            }
            if let Some(found) = find_named_binary(trimmed, home, env_path, probe_login_shell) {
                return Ok(found);
            }
            return Err(format!(
                "Claude Code CLI (`{trimmed}`) was not found on PATH or in standard install locations."
            ));
        }
    }

    find_named_binary("claude", home, env_path, probe_login_shell).ok_or_else(|| {
        "Claude Code CLI (`claude`) was not detected on this machine. Install Claude Code or specify its binary path."
            .to_owned()
    })
}

fn has_path_separator(raw: &str) -> bool {
    raw.contains('/') || raw.contains('\\')
}

fn find_named_binary(
    name: &str,
    home: Option<&Path>,
    env_path: Option<&OsString>,
    probe_login_shell: bool,
) -> Option<PathBuf> {
    if let Some(path_val) = env_path
        && let Some(found) = find_in_path_var(path_val, name)
    {
        return Some(found);
    }

    // Fast path: check well-known install directories before spawning a login shell.
    let known = well_known_claude_dirs(home);
    if let Some(found) = find_claude_in_dirs(&known, name) {
        return Some(found);
    }

    if probe_login_shell && let Some(login_path) = read_login_shell_path() {
        let login_os = OsString::from(login_path);
        if let Some(found) = find_in_path_var(&login_os, name) {
            return Some(found);
        }
    }

    None
}

fn find_in_path_var(path_var: &OsString, name: &str) -> Option<PathBuf> {
    let dirs: Vec<PathBuf> = std::env::split_paths(path_var)
        .filter(|dir| !dir.as_os_str().is_empty())
        .collect();
    find_claude_in_dirs(&dirs, name)
}

/// Searches `dirs` in order for `name` (respecting executable permissions on Unix and Windows
/// launcher extensions + shim unwrapping on Windows).
pub(crate) fn find_claude_in_dirs(dirs: &[PathBuf], name: &str) -> Option<PathBuf> {
    for dir in dirs {
        if let Some(found) = resolve_in_dir(dir, name) {
            return Some(found);
        }
    }
    None
}

fn resolve_explicit_path(path: &Path) -> Option<PathBuf> {
    if is_executable_file(path) {
        return Some(unwrap_windows_shim(path));
    }
    #[cfg(windows)]
    if path.extension().is_none()
        && let (Some(parent), Some(stem)) =
            (path.parent(), path.file_name().and_then(|s| s.to_str()))
    {
        return resolve_in_dir(parent, stem);
    }
    None
}

fn resolve_in_dir(dir: &Path, name: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if Path::new(name).extension().is_none() {
            for ext in [".exe", ".cmd", ".bat", ""] {
                let candidate = dir.join(format!("{name}{ext}"));
                if is_executable_file(&candidate) {
                    return Some(unwrap_windows_shim(&candidate));
                }
            }
            return None;
        }
    }
    let candidate = dir.join(name);
    is_executable_file(&candidate).then(|| unwrap_windows_shim(&candidate))
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        (meta.permissions().mode() & 0o111) != 0
    }
    #[cfg(windows)]
    {
        path.extension()
            .and_then(|ext| ext.to_str())
            .is_none_or(|ext| {
                matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "exe" | "cmd" | "bat" | "ps1"
                )
            })
    }
    #[cfg(not(any(unix, windows)))]
    {
        true
    }
}

/// On Windows, npm/WinGet `.cmd` shims live beside the native `claude.exe` inside `node_modules`
/// or `Packages`; returning the `.exe` directly avoids `cmd.exe` shim issues when spawning.
fn unwrap_windows_shim(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let is_shim = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "cmd" | "bat" | "ps1"));
        if is_shim && let Some(dir) = path.parent() {
            let candidates = [
                dir.join("node_modules")
                    .join("@anthropic-ai")
                    .join("claude-code")
                    .join("bin")
                    .join("claude.exe"),
                dir.join("..")
                    .join("Packages")
                    .join("Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe")
                    .join("claude.exe"),
            ];
            for candidate in candidates {
                if candidate.is_file() {
                    return candidate;
                }
            }
        }
    }
    path.to_path_buf()
}

/// Returns well-known per-user and system directories where `claude` may be installed.
#[must_use]
pub(crate) fn well_known_claude_dirs(home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(not(windows))]
    {
        if let Some(home) = home {
            dirs.push(home.join(".local").join("bin"));
            dirs.push(home.join(".claude").join("local"));
            dirs.push(home.join(".claude").join("local").join("bin"));
            dirs.push(home.join(".npm-global").join("bin"));
            dirs.push(home.join(".volta").join("bin"));
            dirs.push(home.join(".bun").join("bin"));
            dirs.push(home.join(".asdf").join("shims"));
            dirs.push(home.join(".local").join("share").join("mise").join("shims"));
            dirs.push(home.join(".fnm").join("current").join("bin"));
            dirs.push(home.join(".nvm").join("current").join("bin"));
            if let Some(nvm_bin) = latest_nvm_node_bin(home) {
                dirs.push(nvm_bin);
            }
        }
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(
            Path::new("/")
                .join("home")
                .join("linuxbrew")
                .join(".linuxbrew")
                .join("bin"),
        );
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/usr/bin"));
    }
    #[cfg(windows)]
    {
        if let Some(home) = home {
            dirs.push(home.join(".local").join("bin"));
            dirs.push(home.join(".claude").join("local"));
            dirs.push(home.join(".bun").join("bin"));
            dirs.push(home.join("scoop").join("shims"));
        }
        for (env_name, suffix) in [
            ("APPDATA", &["npm"][..]),
            ("LOCALAPPDATA", &["Programs", "claude"]),
            ("LOCALAPPDATA", &["pnpm"]),
            ("LOCALAPPDATA", &["Volta", "bin"]),
            ("LOCALAPPDATA", &["Microsoft", "WinGet", "Links"]),
        ] {
            if let Some(base) = std::env::var_os(env_name).filter(|v| !v.is_empty()) {
                let mut dir = PathBuf::from(base);
                for segment in suffix {
                    dir.push(segment);
                }
                dirs.push(dir);
            }
        }
    }
    dirs
}

#[cfg(not(windows))]
fn latest_nvm_node_bin(home: &Path) -> Option<PathBuf> {
    let versions_dir = home.join(".nvm").join("versions").join("node");
    let entries = std::fs::read_dir(versions_dir).ok()?;
    let mut candidates: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path().join("bin"))
        .filter(|bin| bin.is_dir())
        .collect();
    candidates.sort();
    candidates.pop()
}

fn host_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .or_else(|| std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()))
        .map(PathBuf::from)
}

/// Captures `PATH` from the user's Unix login shell (bounded by a 3s timeout), cached
/// after the first successful lookup.
fn read_login_shell_path() -> Option<&'static str> {
    if let Some(cached) = CACHED_LOGIN_PATH.get() {
        return Some(cached.as_str());
    }
    #[cfg(unix)]
    {
        let mut shells: Vec<PathBuf> = Vec::new();
        if let Some(env_shell) = std::env::var_os("SHELL").filter(|s| !s.is_empty()) {
            shells.push(PathBuf::from(env_shell));
        }
        #[cfg(target_os = "macos")]
        let default_shell = PathBuf::from("/bin/zsh");
        #[cfg(not(target_os = "macos"))]
        let default_shell = PathBuf::from("/bin/bash");
        if !shells.contains(&default_shell) {
            shells.push(default_shell);
        }
        let sh = PathBuf::from("/bin/sh");
        if !shells.contains(&sh) {
            shells.push(sh);
        }

        let cmd_script = format!("printf '{PATH_START_MARKER}%s{PATH_END_MARKER}' \"$PATH\"");
        for shell in shells {
            if !shell.is_file() {
                continue;
            }
            if let Some(out) = run_sync_bounded(&shell, &["-lc", &cmd_script], LOGIN_SHELL_TIMEOUT)
                && let Some(extracted) = extract_marked_path(&out)
            {
                CACHED_LOGIN_PATH.set(extracted).ok();
                return CACHED_LOGIN_PATH.get().map(String::as_str);
            }
        }
        #[cfg(target_os = "macos")]
        {
            if let Some(out) = run_sync_bounded(
                Path::new("/bin/launchctl"),
                &["getenv", "PATH"],
                Duration::from_secs(2),
            ) {
                let trimmed = out.trim();
                if !trimmed.is_empty() {
                    CACHED_LOGIN_PATH.set(trimmed.to_owned()).ok();
                    return CACHED_LOGIN_PATH.get().map(String::as_str);
                }
            }
        }
    }
    None
}

/// Extracts `PATH` wrapped between `PATH_START_MARKER` and `PATH_END_MARKER`.
#[cfg(any(unix, test))]
pub(crate) fn extract_marked_path(output: &str) -> Option<String> {
    let start = output.find(PATH_START_MARKER)? + PATH_START_MARKER.len();
    let tail = &output[start..];
    let end = tail.find(PATH_END_MARKER)?;
    let value = tail[..end].trim();
    (!value.is_empty()).then(|| value.to_owned())
}

#[cfg(unix)]
fn run_sync_bounded(program: &Path, args: &[&str], budget: Duration) -> Option<String> {
    use std::time::Instant;

    let mut cmd = std::process::Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    // Read stdout on a short-lived thread so pipe buffers never deadlock `try_wait`.
    let reader = std::thread::spawn(move || {
        use std::io::Read as _;
        let mut buf = Vec::new();
        let mut limited = (&mut stdout).take(MAX_OUTPUT_READ);
        limited.read_to_end(&mut buf).ok();
        buf
    });
    let deadline = Instant::now() + budget;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(20));
            }
            Ok(None) | Err(_) => {
                child.kill().ok();
                child.wait().ok();
                break None;
            }
        }
    }?;
    let bytes = reader.join().ok()?;
    if !status.success() {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn build_child_path(
    binary: &Path,
    env_path: Option<&OsString>,
    probe_login_shell: bool,
) -> Option<OsString> {
    let mut entries: Vec<PathBuf> = Vec::new();
    if let Some(parent) = binary.parent().filter(|p| !p.as_os_str().is_empty()) {
        entries.push(parent.to_path_buf());
    }
    if let Some(path_var) = env_path {
        for dir in std::env::split_paths(path_var) {
            if !dir.as_os_str().is_empty() && !entries.contains(&dir) {
                entries.push(dir);
            }
        }
    }
    if probe_login_shell && let Some(login_path) = CACHED_LOGIN_PATH.get() {
        for dir in std::env::split_paths(login_path) {
            if !dir.as_os_str().is_empty() && !entries.contains(&dir) {
                entries.push(dir);
            }
        }
    }
    std::env::join_paths(entries).ok()
}

#[derive(Debug)]
struct CommandOutput {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

async fn run_cli_command(
    binary: &Path,
    args: &[&str],
    config_dir: Option<&Path>,
    child_path: Option<&OsString>,
    budget: Duration,
) -> Result<CommandOutput, String> {
    let mut cmd = tokio::process::Command::new(binary);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .env_remove("CLAUDECODE")
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("ANTHROPIC_AUTH_TOKEN")
        .env_remove("ANTHROPIC_BASE_URL");
    if let Some(path) = child_path {
        cmd.env("PATH", path);
    }
    if let Some(dir) = config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    let output = tokio::time::timeout(budget, cmd.output())
        .await
        .map_err(|_| {
            format!(
                "Timed out after {}s while running `{}`.",
                budget.as_secs(),
                binary.display()
            )
        })?
        .map_err(|error| format!("Could not run `{}`: {error}", binary.display()))?;

    let clamp = |bytes: Vec<u8>| {
        let len = bytes.len().min(MAX_OUTPUT_BYTES);
        String::from_utf8_lossy(&bytes[..len]).into_owned()
    };
    Ok(CommandOutput {
        code: output.status.code(),
        stdout: clamp(output.stdout),
        stderr: clamp(output.stderr),
    })
}

async fn probe_version(binary: &Path, child_path: Option<&OsString>) -> Option<String> {
    let out = run_cli_command(binary, &["--version"], None, child_path, VERSION_TIMEOUT)
        .await
        .ok()?;
    if out.code != Some(0) {
        return None;
    }
    parse_claude_version(&out.stdout)
}

#[derive(Debug, Default, PartialEq, Eq)]
struct ParsedAuth {
    logged_in: bool,
    auth_method: Option<String>,
    subscription: Option<String>,
    email: Option<String>,
    org_name: Option<String>,
    config_directory: Option<String>,
}

enum AuthProbeOutcome {
    Ready(ParsedAuth),
    NotLoggedIn(ParsedAuth),
    Error(String),
}

async fn probe_auth(
    binary: &Path,
    config_dir: Option<&Path>,
    child_path: Option<&OsString>,
) -> AuthProbeOutcome {
    let json_out = match run_cli_command(
        binary,
        &["auth", "status", "--json"],
        config_dir,
        child_path,
        AUTH_STATUS_TIMEOUT,
    )
    .await
    {
        Ok(out) => out,
        Err(err) => return AuthProbeOutcome::Error(err),
    };

    if let Some(parsed) = parse_auth_status_json(&json_out.stdout) {
        return if parsed.logged_in {
            AuthProbeOutcome::Ready(parsed)
        } else {
            AuthProbeOutcome::NotLoggedIn(parsed)
        };
    }

    // Fallback for older CLIs that don't support `--json` or emitted plain text.
    let combined = format!("{}\n{}", json_out.stdout, json_out.stderr);
    let lower = combined.to_ascii_lowercase();
    if lower.contains("unknown option") || lower.contains("unrecognized") {
        let text_out = match run_cli_command(
            binary,
            &["auth", "status"],
            config_dir,
            child_path,
            AUTH_STATUS_TIMEOUT,
        )
        .await
        {
            Ok(out) => out,
            Err(err) => return AuthProbeOutcome::Error(err),
        };
        if let Some(parsed) =
            parse_auth_status_text(&text_out.stdout, &text_out.stderr, text_out.code)
        {
            return if parsed.logged_in {
                AuthProbeOutcome::Ready(parsed)
            } else {
                AuthProbeOutcome::NotLoggedIn(parsed)
            };
        }
        return AuthProbeOutcome::Error(diagnostic_from_output(&text_out));
    }

    if let Some(parsed) = parse_auth_status_text(&json_out.stdout, &json_out.stderr, json_out.code)
    {
        return if parsed.logged_in {
            AuthProbeOutcome::Ready(parsed)
        } else {
            AuthProbeOutcome::NotLoggedIn(parsed)
        };
    }

    AuthProbeOutcome::Error(diagnostic_from_output(&json_out))
}

fn diagnostic_from_output(out: &CommandOutput) -> String {
    let raw = [out.stderr.trim(), out.stdout.trim()]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or("Unexpected output from `claude auth status`.");
    let first_line = raw.lines().next().unwrap_or(raw).trim();
    let short: String = first_line.chars().take(240).collect();
    if let Some(code) = out.code {
        format!("`claude auth status` exited with status {code}: {short}")
    } else {
        short
    }
}

/// Extracts the semver-like version token from `claude --version` output (e.g. `2.1.322 (Claude Code)`).
#[must_use]
pub(crate) fn parse_claude_version(stdout: &str) -> Option<String> {
    let line = stdout.lines().map(str::trim).find(|l| !l.is_empty())?;
    let token = line.split_whitespace().find(|word| {
        word.trim_start_matches('v')
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit())
    })?;
    Some(token.trim_start_matches('v').to_owned())
}

/// Parses `claude auth status --json` output (tolerating surrounding non-JSON lines).
fn parse_auth_status_json(stdout: &str) -> Option<ParsedAuth> {
    let start = stdout.find('{')?;
    let end = stdout.rfind('}')?;
    if end < start {
        return None;
    }
    let value: Value = serde_json::from_str(&stdout[start..=end]).ok()?;
    let logged_in = value.get("loggedIn")?.as_bool()?;
    let str_field = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let subscription_type = str_field("subscriptionType");
    let plan_tier = str_field("planTier");
    let subscription =
        format_subscription_label(plan_tier.as_deref(), subscription_type.as_deref());
    Some(ParsedAuth {
        logged_in,
        auth_method: str_field("authMethod"),
        subscription,
        email: str_field("email"),
        org_name: str_field("orgName"),
        config_directory: str_field("configDirectory"),
    })
}

/// Parses human-readable `claude auth status` output when JSON is unavailable.
fn parse_auth_status_text(stdout: &str, stderr: &str, code: Option<i32>) -> Option<ParsedAuth> {
    let combined = format!("{stdout}\n{stderr}");
    let trimmed = combined.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("not logged in")
        || lower.contains("not signed in")
        || lower.contains("logged in: false")
        || lower.contains("please run `claude auth login`")
        || lower.contains("please log in")
    {
        return Some(ParsedAuth {
            logged_in: false,
            ..ParsedAuth::default()
        });
    }
    let mut parsed = ParsedAuth::default();
    for line in trimmed.lines() {
        let Some((key, val)) = line.split_once(':') else {
            continue;
        };
        let key_norm = key.trim().to_ascii_lowercase().replace(' ', "");
        let val = val.trim();
        if val.is_empty() {
            continue;
        }
        match key_norm.as_str() {
            "email" => parsed.email = Some(val.to_owned()),
            "organization" | "org" => parsed.org_name = Some(val.to_owned()),
            "loginmethod" | "authmethod" | "plan" | "subscription" => {
                parsed.subscription = Some(val.to_owned());
            }
            "loggedin" => {
                if val.eq_ignore_ascii_case("true") {
                    parsed.logged_in = true;
                } else if val.eq_ignore_ascii_case("false") {
                    return Some(ParsedAuth {
                        logged_in: false,
                        ..ParsedAuth::default()
                    });
                }
            }
            _ => {}
        }
    }
    if code == Some(0)
        && (parsed.logged_in
            || parsed.email.is_some()
            || parsed.subscription.is_some()
            || lower.contains("logged in"))
    {
        parsed.logged_in = true;
        return Some(parsed);
    }
    None
}

/// Formats `planTier` / `subscriptionType` into a concise user-facing subscription label.
#[must_use]
pub(crate) fn format_subscription_label(
    plan_tier: Option<&str>,
    subscription_type: Option<&str>,
) -> Option<String> {
    let raw = plan_tier
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| subscription_type.map(str::trim).filter(|s| !s.is_empty()))?;
    let norm = raw.to_ascii_lowercase().replace([' ', '-', '_'], "");
    let label = match norm.as_str() {
        "max20x" | "max20" | "claudemax20xsubscription" => "Claude Max (20x)".to_owned(),
        "max5x" | "max5" | "claudemax5xsubscription" => "Claude Max (5x)".to_owned(),
        "max" | "maxplan" | "claudemaxsubscription" => "Claude Max".to_owned(),
        "pro" | "proplan" | "claudeprosubscription" => "Claude Pro".to_owned(),
        "team" | "claudeteamsubscription" => "Claude Team".to_owned(),
        "enterprise" | "claudeenterprisesubscription" => "Claude Enterprise".to_owned(),
        "free" | "claudefreesubscription" => "Claude Free".to_owned(),
        _ => format!("Claude {raw}"),
    };
    Some(label)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_version_and_marked_path_outputs() {
        assert_eq!(
            parse_claude_version("2.1.322 (Claude Code)\n"),
            Some("2.1.322".to_owned())
        );
        assert_eq!(
            parse_claude_version("\nv2.0.15\n"),
            Some("2.0.15".to_owned())
        );
        assert_eq!(parse_claude_version("   \n"), None);

        let noisy = format!(
            "Welcome banner\n{PATH_START_MARKER}/opt/homebrew/bin:/usr/bin{PATH_END_MARKER}\ntrailing"
        );
        assert_eq!(
            extract_marked_path(&noisy),
            Some("/opt/homebrew/bin:/usr/bin".to_owned())
        );
        assert_eq!(extract_marked_path("no markers"), None);
    }

    #[test]
    fn parses_json_and_text_auth_status_and_subscription_tiers() {
        let ready = r#"
        notice before json
        {
          "loggedIn": true,
          "authMethod": "claude.ai",
          "apiProvider": "firstParty",
          "configDirectory": "/home/example/.claude",
          "email": "user@example.com",
          "orgName": "Example Org",
          "subscriptionType": "max",
          "planTier": "max_20x"
        }
        "#;
        assert_eq!(
            parse_auth_status_json(ready),
            Some(ParsedAuth {
                logged_in: true,
                auth_method: Some("claude.ai".to_owned()),
                subscription: Some("Claude Max (20x)".to_owned()),
                email: Some("user@example.com".to_owned()),
                org_name: Some("Example Org".to_owned()),
                config_directory: Some("/home/example/.claude".to_owned()),
            })
        );

        let signed_out = r#"{"loggedIn": false, "authMethod": "none"}"#;
        assert_eq!(
            parse_auth_status_json(signed_out),
            Some(ParsedAuth {
                logged_in: false,
                auth_method: Some("none".to_owned()),
                subscription: None,
                email: None,
                org_name: None,
                config_directory: None,
            })
        );

        let text_signed_out = parse_auth_status_text(
            "Not logged in. Please run `claude auth login`.",
            "",
            Some(1),
        );
        assert!(!text_signed_out.unwrap().logged_in);

        let text_ready = parse_auth_status_text(
            "Login method: Claude Pro\nOrganization: Example Org\nEmail: user@example.com\n",
            "",
            Some(0),
        )
        .unwrap();
        assert!(text_ready.logged_in);
        assert_eq!(text_ready.email.as_deref(), Some("user@example.com"));
        assert_eq!(text_ready.org_name.as_deref(), Some("Example Org"));
        assert_eq!(text_ready.subscription.as_deref(), Some("Claude Pro"));

        assert_eq!(
            format_subscription_label(None, Some("pro")),
            Some("Claude Pro".to_owned())
        );
        assert_eq!(
            format_subscription_label(Some("max_5x"), Some("max")),
            Some("Claude Max (5x)".to_owned())
        );
    }

    #[test]
    fn expands_tilde_and_finds_binaries_in_well_known_dirs() {
        let home = Path::new("/home/example");
        assert_eq!(
            expand_tilde("~/.claude-work", Some(home)),
            PathBuf::from("/home/example/.claude-work")
        );
        assert_eq!(expand_tilde("~", Some(home)), home.to_path_buf());
        assert_eq!(
            expand_tilde("/opt/bin/claude", Some(home)),
            PathBuf::from("/opt/bin/claude")
        );

        let dirs = well_known_claude_dirs(Some(home));
        assert!(dirs.contains(&home.join(".local").join("bin")));
        assert!(dirs.contains(&home.join(".claude").join("local")));
    }

    #[cfg(unix)]
    fn write_executable(path: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt as _;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, body).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn probes_all_four_states_with_isolated_mock_binaries() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        std::fs::create_dir_all(&home).unwrap();

        // 1. not_installed
        let probe = SystemClaudeProbe::isolated(None, Some(home.clone()), Some(OsString::new()));
        let missing = probe.probe(&ClaudeProbeRequest::default()).await.unwrap();
        assert_eq!(missing.state, ClaudeCliState::NotInstalled);
        assert!(!missing.logged_in);
        assert_eq!(missing.binary_path, None);

        // 2. installed_not_logged_in (placed in ~/.local/bin so well-known fallback finds it)
        let local_claude = home.join(".local").join("bin").join("claude");
        write_executable(
            &local_claude,
            "#!/bin/sh\n\
             if [ \"$1\" = \"--version\" ]; then echo \"2.1.322 (Claude Code)\"; exit 0; fi\n\
             if [ \"$1\" = \"auth\" ] && [ \"$2\" = \"status\" ]; then\n\
               echo '{\"loggedIn\":false,\"authMethod\":\"none\"}'\n\
               exit 1\n\
             fi\n\
             exit 1\n",
        );
        let signed_out = probe.probe(&ClaudeProbeRequest::default()).await.unwrap();
        assert_eq!(signed_out.state, ClaudeCliState::InstalledNotLoggedIn);
        assert!(!signed_out.logged_in);
        assert_eq!(signed_out.version.as_deref(), Some("2.1.322"));
        assert_eq!(
            signed_out.binary_path.as_deref(),
            Some(local_claude.to_string_lossy().as_ref())
        );

        // 3. ready with custom binaryPath + CLAUDE_CONFIG_DIR forwarding & ANTHROPIC_API_KEY stripped
        let alt_claude = tmp.path().join("custom").join("claude-alt");
        let alt_cfg = home.join(".claude-work");
        write_executable(
            &alt_claude,
            "#!/bin/sh\n\
             if [ \"$1\" = \"--version\" ]; then echo \"2.2.0 (Claude Code)\"; exit 0; fi\n\
             if [ \"$1\" = \"auth\" ] && [ \"$2\" = \"status\" ]; then\n\
               if [ -n \"$ANTHROPIC_API_KEY\" ]; then exit 99; fi\n\
               printf '{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"subscriptionType\":\"max\",\"planTier\":\"max_20x\",\"email\":\"user@example.com\",\"configDirectory\":\"%s\"}\\n' \"$CLAUDE_CONFIG_DIR\"\n\
               exit 0\n\
             fi\n\
             exit 1\n",
        );
        let ready = probe
            .probe(&ClaudeProbeRequest {
                binary_path: Some(alt_claude.clone()),
                config_dir: Some(PathBuf::from("~/.claude-work")),
            })
            .await
            .unwrap();
        assert_eq!(ready.state, ClaudeCliState::Ready);
        assert!(ready.logged_in);
        assert_eq!(ready.version.as_deref(), Some("2.2.0"));
        assert_eq!(ready.subscription.as_deref(), Some("Claude Max (20x)"));
        assert_eq!(ready.email.as_deref(), Some("user@example.com"));
        assert_eq!(
            ready.config_dir.as_deref(),
            Some(alt_cfg.to_string_lossy().as_ref())
        );

        // 4. error when explicit path crashes / prints unparseable failure
        let broken_claude = tmp.path().join("custom").join("claude-broken");
        write_executable(
            &broken_claude,
            "#!/bin/sh\n\
             if [ \"$1\" = \"--version\" ]; then echo \"2.1.0 (Claude Code)\"; exit 0; fi\n\
             echo \"fatal keystore read error\" >&2\n\
             exit 2\n",
        );
        let errored = probe
            .probe(&ClaudeProbeRequest {
                binary_path: Some(broken_claude),
                config_dir: None,
            })
            .await
            .unwrap();
        assert_eq!(errored.state, ClaudeCliState::Error);
        assert!(!errored.logged_in);
        assert!(
            errored
                .detail
                .as_deref()
                .unwrap_or_default()
                .contains("fatal keystore read error")
        );

        // 5. explicit non-existent path returns NotInstalled instead of falling back to ~/.local/bin
        let missing_explicit = probe
            .probe(&ClaudeProbeRequest {
                binary_path: Some(tmp.path().join("does-not-exist").join("claude")),
                config_dir: None,
            })
            .await
            .unwrap();
        assert_eq!(missing_explicit.state, ClaudeCliState::NotInstalled);
    }
}

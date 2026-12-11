//! OS filesystem and process confinement for registry-installed ACP agents.
//!
//! Wraps agent launches with Linux bubblewrap (`bwrap`) or macOS Seatbelt (`sandbox-exec`)
//! when available or required, failing closed when an explicit sandbox mode is missing from the
//! host and logging a warning before falling back to direct execution in `SandboxMode::Auto`.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use opensecond_core::providers::SandboxMode;

/// Linux bubblewrap binary path.
pub const BWRAP_PATH: &str = "/usr/bin/bwrap";
/// Isolated `HOME` mount target inside Linux bubblewrap sandboxes.
pub const BWRAP_SANDBOX_HOME: &str = "/sandbox-home";
/// macOS Seatbelt binary path.
pub const SANDBOX_EXEC_PATH: &str = "/usr/bin/sandbox-exec";

/// Parameters describing how an agent command should be confined.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SandboxSpec {
    /// Executable program to run inside the sandbox.
    pub program: PathBuf,
    /// Arguments passed to `program`.
    pub args: Vec<String>,
    /// Session working directory (writable).
    pub cwd: PathBuf,
    /// Additional session directories (writable).
    pub add_dirs: Vec<PathBuf>,
    /// Optional read-only agent installation directory.
    pub install_dir: Option<PathBuf>,
    /// Dedicated isolated home directory for this agent instance (writable).
    pub isolated_home: PathBuf,
    /// Requested sandbox enforcement mode.
    pub mode: SandboxMode,
}

/// Errors returned when constructing or enforcing an OS sandbox wrapper.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SandboxError {
    /// `bwrap` mode was requested, but `/usr/bin/bwrap` is missing.
    #[error("bwrap sandbox requested, but {0} is not available")]
    BwrapUnavailable(String),
    /// `sandbox-exec` mode was requested, but `/usr/bin/sandbox-exec` is missing.
    #[error("sandbox-exec sandbox requested, but {0} is not available")]
    SandboxExecUnavailable(String),
    /// A path contains NUL or unsupported control characters for sandbox policy generation.
    #[error("invalid sandbox path {0}: {1}")]
    InvalidPath(PathBuf, String),
}

/// Detects the platform's available OS sandbox backend, if any.
#[must_use]
pub fn detect_available() -> Option<SandboxMode> {
    detect_available_with(Path::new(BWRAP_PATH), Path::new(SANDBOX_EXEC_PATH))
}

fn detect_available_with(bwrap: &Path, sandbox_exec: &Path) -> Option<SandboxMode> {
    if cfg!(target_os = "linux") {
        bwrap.is_file().then_some(SandboxMode::Bwrap)
    } else if cfg!(target_os = "macos") {
        sandbox_exec.is_file().then_some(SandboxMode::SandboxExec)
    } else {
        None
    }
}

/// Wraps `spec.program` and `spec.args` according to `spec.mode`.
///
/// # Errors
/// Returns [`SandboxError`] when an explicit sandbox backend (`Bwrap` or `SandboxExec`) is
/// unavailable on the host or a path is invalid for sandbox configuration.
pub fn wrap_command(spec: &SandboxSpec) -> Result<(PathBuf, Vec<String>), SandboxError> {
    wrap_command_with(
        spec,
        Path::new(BWRAP_PATH),
        Path::new(SANDBOX_EXEC_PATH),
        host_user_home().as_deref(),
    )
}

fn wrap_command_with(
    spec: &SandboxSpec,
    bwrap: &Path,
    sandbox_exec: &Path,
    user_home: Option<&Path>,
) -> Result<(PathBuf, Vec<String>), SandboxError> {
    match spec.mode {
        SandboxMode::Off => Ok((spec.program.clone(), spec.args.clone())),
        SandboxMode::Bwrap => {
            if !bwrap.is_file() {
                return Err(SandboxError::BwrapUnavailable(bwrap.display().to_string()));
            }
            let args = bwrap_args(spec)?;
            Ok((bwrap.to_path_buf(), args))
        }
        SandboxMode::SandboxExec => {
            if !sandbox_exec.is_file() {
                return Err(SandboxError::SandboxExecUnavailable(
                    sandbox_exec.display().to_string(),
                ));
            }
            let profile = seatbelt_profile(spec, user_home)?;
            let mut args = vec!["-p".to_owned(), profile, spec.program.display().to_string()];
            args.extend(spec.args.iter().cloned());
            Ok((sandbox_exec.to_path_buf(), args))
        }
        SandboxMode::Auto => match detect_available_with(bwrap, sandbox_exec) {
            Some(SandboxMode::Bwrap) => {
                let args = bwrap_args(spec)?;
                Ok((bwrap.to_path_buf(), args))
            }
            Some(SandboxMode::SandboxExec) => {
                let profile = seatbelt_profile(spec, user_home)?;
                let mut args = vec!["-p".to_owned(), profile, spec.program.display().to_string()];
                args.extend(spec.args.iter().cloned());
                Ok((sandbox_exec.to_path_buf(), args))
            }
            _ => {
                tracing::warn!(
                    program = %spec.program.display(),
                    "no OS sandbox available; launching ACP agent without OS confinement"
                );
                Ok((spec.program.clone(), spec.args.clone()))
            }
        },
    }
}

/// Builds the bubblewrap (`bwrap`) argument list for `spec`.
///
/// Only standard read-only OS trees, `spec.install_dir` (read-only), `spec.cwd`, `spec.add_dirs`,
/// and `spec.isolated_home` (bound as `/sandbox-home`) are mounted; host `~/.ssh`, `~/.aws`,
/// `~/.claude*`, and runner `secrets/` are never mounted.
///
/// # Errors
/// Returns [`SandboxError::InvalidPath`] if any path contains a NUL byte.
pub fn bwrap_args(spec: &SandboxSpec) -> Result<Vec<String>, SandboxError> {
    let check = |p: &Path| -> Result<String, SandboxError> {
        let s = p.display().to_string();
        if s.contains('\0') {
            return Err(SandboxError::InvalidPath(
                p.to_path_buf(),
                "path contains NUL byte".to_owned(),
            ));
        }
        Ok(s)
    };

    let cwd = check(&spec.cwd)?;
    let isolated_home = check(&spec.isolated_home)?;
    let program = check(&spec.program)?;

    let mut args: Vec<String> = [
        "--die-with-parent",
        "--new-session",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
        "--ro-bind",
        "/usr",
        "/usr",
        "--ro-bind-try",
        "/lib",
        "/lib",
        "--ro-bind-try",
        "/lib64",
        "/lib64",
        "--ro-bind-try",
        "/bin",
        "/bin",
        "--ro-bind-try",
        "/etc",
        "/etc",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect();

    if let Some(install_dir) = &spec.install_dir {
        let dir = check(install_dir)?;
        args.extend(["--ro-bind".to_owned(), dir.clone(), dir]);
    }

    args.extend(["--bind".to_owned(), cwd.clone(), cwd.clone()]);
    for dir in &spec.add_dirs {
        let d = check(dir)?;
        args.extend(["--bind".to_owned(), d.clone(), d]);
    }
    args.extend([
        "--bind".to_owned(),
        isolated_home,
        BWRAP_SANDBOX_HOME.to_owned(),
    ]);
    args.extend(["--chdir".to_owned(), cwd, "--".to_owned(), program]);
    args.extend(spec.args.iter().cloned());
    Ok(args)
}

/// Builds a strict macOS Seatbelt SBPL profile for `spec`.
///
/// Allows process execution, network access, and safe system reads while permitting writes ONLY
/// to `cwd`, `add_dirs`, `/tmp` (`/private/tmp`), and `isolated_home`, and explicitly denying all
/// access to `~/.ssh`, `~/.aws`, `~/.gnupg`, and `~/.claude`.
///
/// # Errors
/// Returns [`SandboxError::InvalidPath`] if any path contains characters unsafe for SBPL literals.
pub fn seatbelt_profile(
    spec: &SandboxSpec,
    user_home: Option<&Path>,
) -> Result<String, SandboxError> {
    let mut profile = String::from(
        "(version 1)\n\
         (deny default)\n\
         (allow process*)\n\
         (allow signal (target self))\n\
         (allow sysctl-read)\n\
         (allow mach-lookup)\n\
         (allow network*)\n\
         (allow file-read*)\n",
    );

    if let Some(home) = user_home {
        let base = sbpl_path(home)?;
        let base = base.trim_end_matches('/');
        for sensitive in [".ssh", ".aws", ".gnupg", ".claude"] {
            writeln!(profile, "(deny file* (subpath \"{base}/{sensitive}\"))").unwrap_or_default();
        }
    }

    let mut write_roots: Vec<PathBuf> = Vec::new();
    let mut push_root = |p: &Path| {
        write_roots.push(p.to_path_buf());
        if let Ok(canon) = std::fs::canonicalize(p)
            && canon != p
        {
            write_roots.push(canon);
        }
    };
    push_root(&spec.cwd);
    for d in &spec.add_dirs {
        push_root(d);
    }
    push_root(&spec.isolated_home);
    write_roots.push(PathBuf::from("/tmp"));
    write_roots.push(PathBuf::from("/private/tmp"));

    for root in write_roots {
        let escaped = sbpl_path(&root)?;
        writeln!(profile, "(allow file-write* (subpath \"{escaped}\"))").unwrap_or_default();
    }
    profile.push_str("(allow file-write* (literal \"/dev/null\") (literal \"/dev/zero\"))\n");
    Ok(profile)
}

fn sbpl_path(path: &Path) -> Result<String, SandboxError> {
    let s = path.to_str().ok_or_else(|| {
        SandboxError::InvalidPath(path.to_path_buf(), "path is not valid UTF-8".to_owned())
    })?;
    if s.contains('\0') || s.contains('\n') || s.contains('\r') || s.contains('"') {
        return Err(SandboxError::InvalidPath(
            path.to_path_buf(),
            "path contains forbidden characters for SBPL".to_owned(),
        ));
    }
    Ok(s.replace('\\', "\\\\"))
}

fn host_user_home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_spec(mode: SandboxMode) -> SandboxSpec {
        SandboxSpec {
            program: PathBuf::from("/runner/acp-registry/tools/amp/1.0.0/linux-x86_64/amp"),
            args: vec!["--acp".to_owned()],
            cwd: PathBuf::from("/workspace/project"),
            add_dirs: vec![PathBuf::from("/workspace/shared")],
            install_dir: Some(PathBuf::from(
                "/runner/acp-registry/tools/amp/1.0.0/linux-x86_64",
            )),
            isolated_home: PathBuf::from("/runner/acp-registry/homes/amp-1"),
            mode,
        }
    }

    #[test]
    fn bwrap_args_mount_only_safe_paths_and_isolated_home() {
        let spec = sample_spec(SandboxMode::Bwrap);
        let args = bwrap_args(&spec).unwrap();
        let joined = args.join(" ");
        assert!(
            joined.contains("--die-with-parent --new-session --proc /proc --dev /dev --tmpfs /tmp")
        );
        assert!(joined.contains("--ro-bind /usr /usr"));
        assert!(joined.contains("--ro-bind /runner/acp-registry/tools/amp/1.0.0/linux-x86_64 /runner/acp-registry/tools/amp/1.0.0/linux-x86_64"));
        assert!(joined.contains("--bind /workspace/project /workspace/project"));
        assert!(joined.contains("--bind /workspace/shared /workspace/shared"));
        assert!(joined.contains("--bind /runner/acp-registry/homes/amp-1 /sandbox-home"));
        assert!(joined.contains("--chdir /workspace/project -- /runner/acp-registry/tools/amp/1.0.0/linux-x86_64/amp --acp"));
        assert!(!joined.contains(".ssh"));
        assert!(!joined.contains(".aws"));
        assert!(!joined.contains(".claude"));
        assert!(!joined.contains("secrets"));
    }

    #[test]
    fn seatbelt_profile_allows_safe_writes_and_denies_sensitive_homes() {
        let spec = sample_spec(SandboxMode::SandboxExec);
        let profile = seatbelt_profile(&spec, Some(Path::new("/Users/example"))).unwrap();
        assert!(profile.contains("(deny default)"));
        assert!(profile.contains("(allow process*)"));
        assert!(profile.contains("(allow network*)"));
        assert!(profile.contains("(allow file-read*)"));
        assert!(profile.contains("(deny file* (subpath \"/Users/example/.ssh\"))"));
        assert!(profile.contains("(deny file* (subpath \"/Users/example/.aws\"))"));
        assert!(profile.contains("(deny file* (subpath \"/Users/example/.gnupg\"))"));
        assert!(profile.contains("(deny file* (subpath \"/Users/example/.claude\"))"));
        assert!(profile.contains("(allow file-write* (subpath \"/workspace/project\"))"));
        assert!(profile.contains("(allow file-write* (subpath \"/workspace/shared\"))"));
        assert!(
            profile.contains("(allow file-write* (subpath \"/runner/acp-registry/homes/amp-1\"))")
        );
        assert!(profile.contains("(allow file-write* (subpath \"/tmp\"))"));
        assert!(profile.contains("(allow file-write* (subpath \"/private/tmp\"))"));
        assert!(!profile.contains("(allow file-write*)"));

        let trailing = seatbelt_profile(&spec, Some(Path::new("/Users/example/"))).unwrap();
        assert!(trailing.contains("(deny file* (subpath \"/Users/example/.ssh\"))"));

        let root = seatbelt_profile(&spec, Some(Path::new("/"))).unwrap();
        assert!(root.contains("(deny file* (subpath \"/.ssh\"))"));
    }

    #[test]
    fn seatbelt_rejects_quote_or_newline_injection_in_paths() {
        let mut spec = sample_spec(SandboxMode::SandboxExec);
        spec.cwd = PathBuf::from("/tmp/bad\")(allow file-write*)");
        let err = seatbelt_profile(&spec, None).unwrap_err();
        assert!(matches!(err, SandboxError::InvalidPath(..)));
    }

    #[test]
    fn off_mode_returns_direct_and_explicit_modes_fail_closed_when_missing() {
        let off = wrap_command_with(
            &sample_spec(SandboxMode::Off),
            Path::new("/nonexistent/bwrap"),
            Path::new("/nonexistent/sandbox-exec"),
            None,
        )
        .unwrap();
        assert_eq!(
            off,
            (
                PathBuf::from("/runner/acp-registry/tools/amp/1.0.0/linux-x86_64/amp"),
                vec!["--acp".to_owned()]
            )
        );

        let err_bwrap = wrap_command_with(
            &sample_spec(SandboxMode::Bwrap),
            Path::new("/nonexistent/bwrap"),
            Path::new("/nonexistent/sandbox-exec"),
            None,
        )
        .unwrap_err();
        assert!(matches!(err_bwrap, SandboxError::BwrapUnavailable(_)));

        let err_seatbelt = wrap_command_with(
            &sample_spec(SandboxMode::SandboxExec),
            Path::new("/nonexistent/bwrap"),
            Path::new("/nonexistent/sandbox-exec"),
            None,
        )
        .unwrap_err();
        assert!(matches!(
            err_seatbelt,
            SandboxError::SandboxExecUnavailable(_)
        ));

        // Auto falls back to direct when neither sandbox binary exists.
        let auto = wrap_command_with(
            &sample_spec(SandboxMode::Auto),
            Path::new("/nonexistent/bwrap"),
            Path::new("/nonexistent/sandbox-exec"),
            None,
        )
        .unwrap();
        assert_eq!(auto, off);
    }

    #[test]
    fn wrap_command_wraps_when_sandbox_binary_exists() {
        let dir = tempfile::tempdir().unwrap();
        let fake_bwrap = dir.path().join("bwrap");
        let fake_seatbelt = dir.path().join("sandbox-exec");
        std::fs::write(&fake_bwrap, "#!/bin/sh\n").unwrap();
        std::fs::write(&fake_seatbelt, "#!/bin/sh\n").unwrap();

        let (prog, args) = wrap_command_with(
            &sample_spec(SandboxMode::Bwrap),
            &fake_bwrap,
            &fake_seatbelt,
            None,
        )
        .unwrap();
        assert_eq!(prog, fake_bwrap);
        assert!(args.contains(&"--die-with-parent".to_owned()));

        let (prog, args) = wrap_command_with(
            &sample_spec(SandboxMode::SandboxExec),
            &fake_bwrap,
            &fake_seatbelt,
            Some(Path::new("/Users/example")),
        )
        .unwrap();
        assert_eq!(prog, fake_seatbelt);
        assert_eq!(args[0], "-p");
        assert!(args[1].contains("(deny default)"));
        assert_eq!(
            args[2],
            "/runner/acp-registry/tools/amp/1.0.0/linux-x86_64/amp"
        );
    }
}

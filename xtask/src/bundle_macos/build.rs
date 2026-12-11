//! Cargo build wrappers, `--remap-path-prefix` flags, and `lipo` helpers for macOS builds.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::Context as _;

use crate::bundle_macos::plan::{BuildProfile, UNIVERSAL_TARGETS};
use crate::bundle_macos::tool;
use crate::{cmd, say};

/// How much `nice` lowers the build's priority.
const NICENESS: &str = "10";

/// `RUSTFLAGS` for a shipped Rust binary: the caller's flags plus `--remap-path-prefix` for
/// the home folder, cargo's registry/git checkouts, and the workspace root so paths in panics and
/// logs carry `~`, `/cargo/...`, and `/opensecond`.
#[must_use]
pub(crate) fn release_rustflags(
    existing: Option<&str>,
    home: Option<&Path>,
    cargo_home: Option<&Path>,
    root: &Path,
) -> String {
    let mut flags: Vec<String> = existing
        .map(str::trim)
        .filter(|flags| !flags.is_empty())
        .map(str::to_owned)
        .into_iter()
        .collect();
    let mut remap = |from: &Path, to: &str| {
        flags.push(format!("--remap-path-prefix={}={to}", from.display()));
    };
    if let Some(home) = home {
        remap(home, "~");
    }
    if let Some(cargo_home) = cargo_home {
        remap(
            &cargo_home.join("registry").join("src"),
            "/cargo/registry/src",
        );
        remap(
            &cargo_home.join("git").join("checkouts"),
            "/cargo/git/checkouts",
        );
    }
    remap(root, "/opensecond");
    flags.join(" ")
}

/// What a `cargo build` invocation builds.
#[derive(Debug, Clone, Copy)]
pub(crate) struct CargoBuild<'a> {
    /// The packages.
    pub(crate) packages: &'a [&'a str],
    /// The profile.
    pub(crate) profile: BuildProfile,
    /// How many compile jobs at once.
    pub(crate) jobs: u16,
    /// A feature to turn on.
    pub(crate) feature: Option<&'a str>,
    /// The `--target`s to build for; empty builds for the host.
    pub(crate) targets: &'a [&'a str],
}

/// The `nice … cargo build …` command for `build`, run in `root` and writing into `target`.
#[must_use]
pub(crate) fn cargo_build(
    cargo: OsString,
    build: &CargoBuild<'_>,
    root: &Path,
    target: &Path,
) -> Command {
    let mut command = Command::new(tool::NICE);
    command.args(["-n", NICENESS]).arg(cargo).arg("build");
    for package in build.packages {
        command.args(["--package", package]);
    }
    command
        .args([
            "--profile",
            build.profile.name(),
            "--message-format=json-render-diagnostics",
        ])
        .args(["--jobs", &build.jobs.to_string()]);
    if let Some(feature) = build.feature {
        command.args(["--features", feature]);
    }
    for triple in build.targets {
        command.args(["--target", triple]);
    }
    command
        .arg("--locked")
        .current_dir(root)
        .env("CARGO_TARGET_DIR", target);
    command
}

/// Joins the binary `name` cargo built for each of [`UNIVERSAL_TARGETS`] into `dir/name` and
/// checks that both architectures are present.
///
/// # Errors
///
/// Fails when a per-arch artifact is missing or `lipo` fails.
pub(crate) fn universal(messages: &str, name: &str, dir: &Path) -> anyhow::Result<PathBuf> {
    let parts = UNIVERSAL_TARGETS
        .iter()
        .map(|target| {
            executable_for(messages, name, target)
                .with_context(|| format!("cargo named no `{name}` binary for {target}"))
        })
        .collect::<anyhow::Result<Vec<_>>>()?;
    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let out = dir.join(name);
    say(&format!("Joining {name} for arm64 and x86_64 with lipo"));
    cmd::run(&mut lipo_command(&parts, &out))?;
    // One arch per check: newer Xcode `lipo` refuses several arches after -verify_arch.
    for arch in ["arm64", "x86_64"] {
        cmd::run(
            Command::new(tool::LIPO)
                .arg(&out)
                .args(["-verify_arch", arch]),
        )?;
    }
    Ok(out)
}

/// The `lipo` command that joins `parts` into the universal binary `out`.
#[must_use]
pub(crate) fn lipo_command(parts: &[PathBuf], out: &Path) -> Command {
    let mut command = Command::new(tool::LIPO);
    command.arg("-create").arg("-output").arg(out).args(parts);
    command
}

/// The path of the binary target `name` cargo built for `target` in cargo's JSON messages.
#[must_use]
pub(crate) fn executable_for(messages: &str, name: &str, target: &str) -> Option<PathBuf> {
    messages
        .lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .filter(|message| message["reason"] == "compiler-artifact")
        .filter(|message| message["target"]["name"] == name)
        .filter(|message| {
            message["target"]["kind"]
                .as_array()
                .is_some_and(|kinds| kinds.iter().any(|kind| kind == "bin"))
        })
        .filter_map(|message| message["executable"].as_str().map(PathBuf::from))
        .find(|path| path.components().any(|part| part.as_os_str() == target))
}

/// The path of the binary target `name` in cargo's `--message-format=json` output.
#[must_use]
pub(crate) fn executable(messages: &str, name: &str) -> Option<PathBuf> {
    messages
        .lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .filter(|message| message["reason"] == "compiler-artifact")
        .filter(|message| message["target"]["name"] == name)
        .filter(|message| {
            message["target"]["kind"]
                .as_array()
                .is_some_and(|kinds| kinds.iter().any(|kind| kind == "bin"))
        })
        .find_map(|message| message["executable"].as_str().map(PathBuf::from))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        CargoBuild, cargo_build, executable, executable_for, lipo_command, release_rustflags,
    };
    use crate::bundle_macos::plan::BuildProfile;
    use crate::cmd::describe;

    #[cfg(unix)]
    #[test]
    fn release_flags_remap_home_cargo_and_the_workspace_after_the_callers_own() {
        let flags = release_rustflags(
            Some(" -C debuginfo=1 "),
            Some(Path::new("/Users/someone")),
            Some(Path::new("/Users/someone/.cargo")),
            Path::new("/Users/someone/src/opensecond"),
        );
        assert_eq!(
            flags,
            "-C debuginfo=1 \
             --remap-path-prefix=/Users/someone=~ \
             --remap-path-prefix=/Users/someone/.cargo/registry/src=/cargo/registry/src \
             --remap-path-prefix=/Users/someone/.cargo/git/checkouts=/cargo/git/checkouts \
             --remap-path-prefix=/Users/someone/src/opensecond=/opensecond"
        );
    }

    #[test]
    fn release_flags_without_a_home_still_remap_the_workspace() {
        assert_eq!(
            release_rustflags(None, None, None, Path::new("/w")),
            "--remap-path-prefix=/w=/opensecond"
        );
    }

    #[test]
    fn cargo_build_passes_packages_profile_jobs_and_targets() {
        let build = CargoBuild {
            packages: &["opensecond-server"],
            profile: BuildProfile::Dist,
            jobs: 4,
            feature: None,
            targets: &["aarch64-apple-darwin", "x86_64-apple-darwin"],
        };
        let command = cargo_build(
            "cargo".into(),
            &build,
            Path::new("/work/opensecond"),
            Path::new("/cache/target"),
        );
        assert_eq!(
            describe(&command),
            "/usr/bin/nice -n 10 cargo build --package opensecond-server --profile dist \
             --message-format=json-render-diagnostics --jobs 4 \
             --target aarch64-apple-darwin --target x86_64-apple-darwin --locked"
        );
    }

    #[test]
    fn each_targets_binary_is_found_and_joined() {
        let messages = [
            r#"{"reason":"compiler-artifact","target":{"kind":["bin"],"name":"opensecond-server"},"executable":"/t/aarch64-apple-darwin/dist/opensecond-server"}"#,
            r#"{"reason":"compiler-artifact","target":{"kind":["bin"],"name":"opensecond-server"},"executable":"/t/x86_64-apple-darwin/dist/opensecond-server"}"#,
        ]
        .join("\n");
        let arm = executable_for(&messages, "opensecond-server", "aarch64-apple-darwin").unwrap();
        let intel = executable_for(&messages, "opensecond-server", "x86_64-apple-darwin").unwrap();
        assert_eq!(
            arm,
            Path::new("/t/aarch64-apple-darwin/dist/opensecond-server")
        );
        assert_eq!(
            intel,
            Path::new("/t/x86_64-apple-darwin/dist/opensecond-server")
        );
        assert_eq!(
            describe(&lipo_command(
                &[arm, intel],
                Path::new("/t/universal-apple-darwin/dist/opensecond-server")
            )),
            "/usr/bin/lipo -create -output /t/universal-apple-darwin/dist/opensecond-server \
             /t/aarch64-apple-darwin/dist/opensecond-server /t/x86_64-apple-darwin/dist/opensecond-server"
        );
        assert_eq!(
            executable(&messages, "opensecond-server").as_deref(),
            Some(Path::new("/t/aarch64-apple-darwin/dist/opensecond-server"))
        );
    }
}

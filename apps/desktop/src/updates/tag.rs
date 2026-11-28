//! A release's tag read as the release pipeline writes it: `vX.Y.Z-alpha.N`, `vX.Y.Z-beta.N`,
//! `vX.Y.Z-rc.N` (N from 1 to 32) or `vX.Y.Z` (final). Its build number is
//! `X·1 000 000 + Y·10 000 + Z·100 + stage`, the stage being N for an alpha, 32 + N for a beta,
//! 64 + N for a release candidate and 99 for a final, so builds rise in the order releases come
//! out, a rebuild of a tag gets the same number, and no counter is kept: `v0.1.0-alpha.1` is
//! 10001, `v0.1.0-beta.1` 10033, `v0.1.0-rc.1` 10065, `v0.1.0` 10099. The same rule as
//! `cargo xtask release version`.

use emberhut_api::releases::Build;

/// Where a release is in its version's life: alphas, then betas, then release candidates, then
/// the final release.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) enum Stage {
    /// `-alpha.N`: early and changing fast.
    Alpha,
    /// `-beta.N`: a steadier preview.
    Beta,
    /// `-rc.N`: a release candidate (a beta, as channels go).
    Candidate,
    /// No suffix: the finished release.
    Final,
}

impl Stage {
    /// The stage of `version` (a tag without its `v`, or a build's version): from its suffix,
    /// a final when it has none it knows.
    #[must_use]
    pub(crate) fn of_version(version: &str) -> Self {
        match version.split_once('-').map(|(_, suffix)| suffix) {
            Some(suffix) if suffix.starts_with("alpha.") => Self::Alpha,
            Some(suffix) if suffix.starts_with("beta.") => Self::Beta,
            Some(suffix) if suffix.starts_with("rc.") => Self::Candidate,
            _ => Self::Final,
        }
    }

    /// Its word beside the app's name and version: `Alpha`, `Beta`, `RC`; none for a final.
    #[must_use]
    pub(crate) fn word(self) -> Option<&'static str> {
        match self {
            Self::Alpha => Some("Alpha"),
            Self::Beta => Some("Beta"),
            Self::Candidate => Some("RC"),
            Self::Final => None,
        }
    }

    /// The suffix that names it in a tag (`-alpha.`), none for a final.
    const fn suffix(self) -> Option<&'static str> {
        match self {
            Self::Alpha => Some("-alpha."),
            Self::Beta => Some("-beta."),
            Self::Candidate => Some("-rc."),
            Self::Final => None,
        }
    }

    /// What it adds to the build for pre-release N (1 to [`MOST`]).
    const fn offset(self) -> u64 {
        match self {
            Self::Alpha => 0,
            Self::Beta => MOST,
            Self::Candidate => 2 * MOST,
            Self::Final => FINAL,
        }
    }
}

/// A release tag, read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Tag {
    /// The version: the tag without its `v` (`0.1.0-alpha.1`).
    pub(crate) version: String,
    /// The build number it gives.
    pub(crate) build: Build,
    /// Its stage, from its suffix.
    pub(crate) stage: Stage,
}

/// The most pre-releases of one stage a version can have.
const MOST: u64 = 32;
/// What a final release adds: above every pre-release of its version.
const FINAL: u64 = 99;

/// `tag` read; `None` unless it is `vX.Y.Z` or `vX.Y.Z-{alpha,beta,rc}.N`, with Y and Z below
/// 100 and N from 1 to 32, written without leading zeros.
#[must_use]
pub(crate) fn parse(tag: &str) -> Option<Tag> {
    let version = tag.strip_prefix('v')?;
    let (base, stage, n) = match version.split_once('-') {
        None => (version, Stage::Final, 0),
        Some((base, suffix)) => {
            let stage = [Stage::Alpha, Stage::Beta, Stage::Candidate]
                .into_iter()
                .find(|stage| {
                    stage
                        .suffix()
                        .is_some_and(|name| suffix.starts_with(&name[1..]))
                })?;
            let text = &suffix[stage.suffix()?.len() - 1..];
            let n = number(text).filter(|n| (1..=MOST).contains(n))?;
            (base, stage, n)
        }
    };
    let mut parts = base.split('.');
    let (major, minor, patch) = (
        number(parts.next()?)?,
        number(parts.next()?)?,
        number(parts.next()?)?,
    );
    if parts.next().is_some() || minor >= 100 || patch >= 100 {
        return None;
    }
    let build = major
        .checked_mul(1_000_000)?
        .checked_add(minor * 10_000 + patch * 100 + stage.offset() + n)?;
    Some(Tag {
        version: version.to_owned(),
        build: Build::new(build),
        stage,
    })
}

/// A whole number in plain digits, no sign and no leading zero.
fn number(text: &str) -> Option<u64> {
    let plain = !text.is_empty()
        && text.bytes().all(|byte| byte.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    plain.then(|| text.parse().ok()).flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(tag: &str) -> Option<u64> {
        parse(tag).map(|tag| tag.build.get())
    }

    #[test]
    fn builds_follow_the_pipelines_rule() {
        assert_eq!(build("v0.1.0-alpha.1"), Some(10001));
        assert_eq!(build("v0.1.0-alpha.32"), Some(10032));
        assert_eq!(build("v0.1.0-beta.1"), Some(10033));
        assert_eq!(build("v0.1.0-rc.1"), Some(10065));
        assert_eq!(build("v0.1.0"), Some(10099));
        assert_eq!(build("v0.1.1-alpha.1"), Some(10101));
        assert_eq!(build("v1.2.3"), Some(1_020_399));
        let alpha = parse("v0.1.0-alpha.1").unwrap();
        assert_eq!(alpha.stage, Stage::Alpha);
        assert_eq!(alpha.version, "0.1.0-alpha.1");
        assert_eq!(parse("v0.1.0-beta.2").unwrap().stage, Stage::Beta);
        assert_eq!(parse("v0.1.0-rc.1").unwrap().stage, Stage::Candidate);
        assert_eq!(parse("v0.1.0").unwrap().stage, Stage::Final);
    }

    #[test]
    fn builds_rise_through_a_versions_life_and_into_the_next() {
        let order = [
            "v0.1.0-alpha.1",
            "v0.1.0-alpha.32",
            "v0.1.0-beta.1",
            "v0.1.0-beta.32",
            "v0.1.0-rc.1",
            "v0.1.0-rc.32",
            "v0.1.0",
            "v0.1.1-alpha.1",
            "v0.2.0",
        ];
        let builds: Vec<_> = order.iter().map(|tag| build(tag).unwrap()).collect();
        assert!(builds.is_sorted(), "{builds:?}");
    }

    #[test]
    fn a_versions_stage_is_its_suffix() {
        assert_eq!(Stage::of_version("0.1.0-alpha.1"), Stage::Alpha);
        assert_eq!(Stage::of_version("0.1.0-beta.3"), Stage::Beta);
        assert_eq!(Stage::of_version("0.1.0-rc.1"), Stage::Candidate);
        assert_eq!(Stage::of_version("0.1.0"), Stage::Final);
        assert_eq!(Stage::Alpha.word(), Some("Alpha"));
        assert_eq!(Stage::Final.word(), None);
    }

    #[test]
    fn anything_else_isnt_a_release_tag() {
        for tag in [
            "",
            "0.1.0",
            "v0.1",
            "v0.1.0.1",
            "v0.100.0",
            "v0.1.100",
            "v0.1.0-alpha.0",
            "v0.1.0-alpha.33",
            "v0.1.0-beta.33",
            "v0.1.0-rc.33",
            "v0.1.0-rc.",
            "v0.1.0-alpha",
            "v0.1.0-gamma.1",
            "v0.1.0-alphas.1",
            "v01.1.0",
            "v0.1.0-rc.01",
            "v+1.0.0",
            "server-v0.1.0",
        ] {
            assert_eq!(parse(tag), None, "{tag:?}");
        }
    }
}

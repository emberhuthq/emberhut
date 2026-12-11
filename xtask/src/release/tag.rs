//! Release tags and the numbers derived from them. A version goes through
//! `vX.Y.Z-alpha.N`, `vX.Y.Z-beta.N`, optionally `vX.Y.Z-rc.N`, and then `vX.Y.Z`. The first three
//! are GitHub pre-releases, and the last is the final release. The workspace's own version stays
//! plain `X.Y.Z`. The tag says which build of it this is, so nothing in `Cargo.toml` changes per
//! tag.

use std::cmp::Ordering;
use std::fmt;

/// The highest number of each pre-release stage (`alpha.32`, `beta.32`, `rc.32`).
pub(crate) const MAX_PRE: u8 = 32;
/// The build number's last two digits for a final release.
const FINAL: u64 = 99;

/// Where a tag is in a version's lifecycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Stage {
    /// `-alpha.N`: early, changing fast.
    Alpha(u8),
    /// `-beta.N`: feature-complete, being tried.
    Beta(u8),
    /// `-rc.N`: a release candidate.
    Rc(u8),
    /// The final release.
    Final,
}

impl Stage {
    /// The build number's last two digits: alpha.N is N, beta.N is 32 + N, rc.N is 64 + N and
    /// final is 99, so the build rises through the lifecycle.
    #[must_use]
    pub(crate) fn number(self) -> u64 {
        let max = u64::from(MAX_PRE);
        match self {
            Self::Alpha(n) => u64::from(n),
            Self::Beta(n) => max + u64::from(n),
            Self::Rc(n) => 2 * max + u64::from(n),
            Self::Final => FINAL,
        }
    }
}

/// Which updater channel a release belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Channel {
    /// Alpha releases.
    Alpha,
    /// Beta releases.
    Beta,
    /// Release candidates.
    Rc,
    /// Final releases.
    Stable,
}

impl Channel {
    /// The channel's name, as `OPENSECOND_CHANNEL` carries it.
    #[must_use]
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Alpha => "alpha",
            Self::Beta => "beta",
            Self::Rc => "rc",
            Self::Stable => "stable",
        }
    }
}

/// A valid release tag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Tag {
    /// `X`.
    pub(crate) major: u64,
    /// `Y`, below 100 so the build number stays ordered.
    pub(crate) minor: u64,
    /// `Z`, below 100 for the same reason.
    pub(crate) patch: u64,
    /// The pre-release stage, or [`Stage::Final`].
    pub(crate) stage: Stage,
}

/// Why a tag isn't a release tag.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TagError {
    /// It doesn't read as `vX.Y.Z`, `vX.Y.Z-alpha.N`, `vX.Y.Z-beta.N` or `vX.Y.Z-rc.N`.
    Format(String),
    /// A number is out of the range the build and MSI numbers can hold.
    Range(String),
}

impl fmt::Display for TagError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Format(tag) => write!(
                f,
                "`{tag}` is not a release tag: use vX.Y.Z-alpha.N, vX.Y.Z-beta.N or vX.Y.Z-rc.N \
                 (N from 1 to {MAX_PRE}) or vX.Y.Z, with no leading zeros"
            ),
            Self::Range(why) => f.write_str(why),
        }
    }
}

impl std::error::Error for TagError {}

/// A version number without leading zeros.
fn number(text: &str) -> Option<u64> {
    let plain = !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    plain.then(|| text.parse().ok()).flatten()
}

/// `X.Y.Z` as three numbers.
fn base(text: &str) -> Option<(u64, u64, u64)> {
    let mut parts = text.split('.');
    let parsed = (
        number(parts.next()?)?,
        number(parts.next()?)?,
        number(parts.next()?)?,
    );
    parts.next().is_none().then_some(parsed)
}

impl Tag {
    /// Reads `tag`.
    ///
    /// # Errors
    ///
    /// [`TagError::Format`] when it isn't one of the four forms, and [`TagError::Range`] when N
    /// isn't 1 to 32, Y or Z is 100 or more, or X is over 255 (the MSI version's limit).
    pub(crate) fn parse(tag: &str) -> Result<Self, TagError> {
        let format = || TagError::Format(tag.to_owned());
        let rest = tag.strip_prefix('v').ok_or_else(format)?;
        let (version, stage) = match rest.split_once('-') {
            None => (rest, Stage::Final),
            Some((version, pre)) => {
                let (kind, n) = pre.split_once('.').ok_or_else(format)?;
                let n = number(n).ok_or_else(format)?;
                let n = match u8::try_from(n) {
                    Ok(n) if (1..=MAX_PRE).contains(&n) => n,
                    _ => {
                        return Err(TagError::Range(format!(
                            "`{tag}`: a pre-release is numbered 1 to {MAX_PRE}"
                        )));
                    }
                };
                let stage = match kind {
                    "alpha" => Stage::Alpha(n),
                    "beta" => Stage::Beta(n),
                    "rc" => Stage::Rc(n),
                    _ => return Err(format()),
                };
                (version, stage)
            }
        };
        let (major, minor, patch) = base(version).ok_or_else(format)?;
        if minor > 99 || patch > 99 {
            return Err(TagError::Range(format!(
                "`{tag}`: the minor and patch numbers stay below 100, so the build number keeps \
                 their order"
            )));
        }
        if major > 255 {
            return Err(TagError::Range(format!(
                "`{tag}`: the major number stays at 255 or below (the MSI version's limit)"
            )));
        }
        Ok(Self {
            major,
            minor,
            patch,
            stage,
        })
    }

    /// The version without the `v`: `0.1.0-alpha.1` (`OPENSECOND_VERSION`).
    #[must_use]
    pub(crate) fn version(&self) -> String {
        match self.stage {
            Stage::Alpha(n) => format!("{}-alpha.{n}", self.base()),
            Stage::Beta(n) => format!("{}-beta.{n}", self.base()),
            Stage::Rc(n) => format!("{}-rc.{n}", self.base()),
            Stage::Final => self.base(),
        }
    }

    /// The plain `X.Y.Z`, which the workspace's version must equal.
    #[must_use]
    pub(crate) fn base(&self) -> String {
        format!("{}.{}.{}", self.major, self.minor, self.patch)
    }

    /// The tag itself, `v` and the version.
    #[must_use]
    pub(crate) fn name(&self) -> String {
        format!("v{}", self.version())
    }

    /// The GitHub release's title: `OpenSecond 0.1.0 alpha 1`, `OpenSecond 0.1.0 beta 2`,
    /// `OpenSecond 0.1.0 RC 1` or `OpenSecond 0.1.0`.
    #[must_use]
    pub(crate) fn title(&self) -> String {
        let base = self.base();
        match self.stage {
            Stage::Alpha(n) => format!("OpenSecond {base} alpha {n}"),
            Stage::Beta(n) => format!("OpenSecond {base} beta {n}"),
            Stage::Rc(n) => format!("OpenSecond {base} RC {n}"),
            Stage::Final => format!("OpenSecond {base}"),
        }
    }

    /// The build number (`OPENSECOND_BUILD`): `X*1_000_000 + Y*10_000 + Z*100` plus the stage's
    /// number ([`Stage::number`]). It rises with every later tag and is the same on a rebuild of
    /// the same tag.
    #[must_use]
    pub(crate) fn build(&self) -> u64 {
        self.major * 1_000_000 + self.minor * 10_000 + self.patch * 100 + self.stage.number()
    }

    /// The updater channel.
    #[must_use]
    pub(crate) fn channel(&self) -> Channel {
        match self.stage {
            Stage::Alpha(_) => Channel::Alpha,
            Stage::Beta(_) => Channel::Beta,
            Stage::Rc(_) => Channel::Rc,
            Stage::Final => Channel::Stable,
        }
    }

    /// Whether the GitHub release is a pre-release: every stage but the final.
    #[must_use]
    pub(crate) fn prerelease(&self) -> bool {
        self.stage != Stage::Final
    }

    /// The Windows installer's `ProductVersion`, `X.Y.(Z*100 + the stage's number)`: MSI compares
    /// only the first three fields, so every tag needs its own third field for upgrades to work.
    #[must_use]
    pub(crate) fn msi_version(&self) -> String {
        format!(
            "{}.{}.{}",
            self.major,
            self.minor,
            self.patch * 100 + self.stage.number()
        )
    }
}

impl PartialOrd for Tag {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Tag {
    /// Tags order by their build number, which is the lifecycle's order.
    fn cmp(&self, other: &Self) -> Ordering {
        self.build().cmp(&other.build())
    }
}

/// The latest release tag before `tag` among `tags` (any text; what isn't a release tag is
/// skipped), by build number.
#[must_use]
pub(crate) fn previous<'a>(tag: &Tag, tags: impl IntoIterator<Item = &'a str>) -> Option<Tag> {
    tags.into_iter()
        .filter_map(|name| Tag::parse(name.trim()).ok())
        .filter(|candidate| candidate < tag)
        .max()
}

/// The `KEY=value` lines `release version` prints for `$GITHUB_ENV`.
#[must_use]
pub(crate) fn env_lines(tag: &Tag, previous: Option<&Tag>) -> Vec<String> {
    vec![
        format!("OPENSECOND_VERSION={}", tag.version()),
        format!("OPENSECOND_BUILD={}", tag.build()),
        format!("OPENSECOND_CHANNEL={}", tag.channel().name()),
        format!("OPENSECOND_PRERELEASE={}", tag.prerelease()),
        format!("OPENSECOND_MSI_VERSION={}", tag.msi_version()),
        format!(
            "OPENSECOND_PREVIOUS_TAG={}",
            previous.map_or_else(String::new, Tag::name)
        ),
        format!("OPENSECOND_TITLE={}", tag.title()),
    ]
}

#[cfg(test)]
mod tests {
    use super::{Channel, Stage, Tag, TagError, env_lines, previous};

    fn tag(text: &str) -> Tag {
        Tag::parse(text).unwrap()
    }

    #[test]
    fn the_lifecycle_has_its_numbers() {
        assert_eq!(tag("v0.1.0-alpha.1").build(), 10001);
        assert_eq!(tag("v0.1.0-alpha.32").build(), 10032);
        assert_eq!(tag("v0.1.0-beta.1").build(), 10033);
        assert_eq!(tag("v0.1.0-rc.1").build(), 10065);
        assert_eq!(tag("v0.1.0-rc.32").build(), 10096);
        assert_eq!(tag("v0.1.0").build(), 10099);
        assert_eq!(tag("v0.1.1-alpha.1").build(), 10101);
        assert_eq!(tag("v1.2.3").build(), 1_020_399);
        assert_eq!(tag("v0.1.0-alpha.1").msi_version(), "0.1.1");
        assert_eq!(tag("v0.1.0-beta.2").msi_version(), "0.1.34");
        assert_eq!(tag("v0.1.0").msi_version(), "0.1.99");
        assert_eq!(tag("v2.3.4-rc.32").msi_version(), "2.3.496");
    }

    #[test]
    fn each_stage_has_its_channel_title_and_version() {
        let cases = [
            (
                "v0.1.0-alpha.1",
                Channel::Alpha,
                "OpenSecond 0.1.0 alpha 1",
                true,
            ),
            (
                "v0.1.0-beta.2",
                Channel::Beta,
                "OpenSecond 0.1.0 beta 2",
                true,
            ),
            ("v0.1.0-rc.1", Channel::Rc, "OpenSecond 0.1.0 RC 1", true),
            ("v0.1.0", Channel::Stable, "OpenSecond 0.1.0", false),
        ];
        for (name, channel, title, prerelease) in cases {
            let parsed = tag(name);
            assert_eq!(parsed.name(), name);
            assert_eq!(parsed.version(), &name[1..]);
            assert_eq!(parsed.base(), "0.1.0");
            assert_eq!(parsed.channel(), channel, "{name}");
            assert_eq!(parsed.title(), title);
            assert_eq!(parsed.prerelease(), prerelease, "{name}");
        }
        assert_eq!(tag("v0.1.0-alpha.3").stage, Stage::Alpha(3));
        assert_eq!(Channel::Stable.name(), "stable");
    }

    #[test]
    fn malformed_tags_are_refused() {
        for bad in [
            "0.1.0",
            "v0.1",
            "v0.1.0.0",
            "v01.1.0",
            "v0.01.0",
            "v0.1.00",
            "v0.1.0-rc",
            "v0.1.0-rc.",
            "v0.1.0-alpha.01",
            "v0.1.0-gamma.1",
            "v0.1.0-Alpha.1",
            "v0.1.0-alpha1",
            "v0.1.0-beta.1.2",
            "v0.1.0+build",
            "v0.1.0 ",
            "v-1.0.0",
            "",
            "v",
        ] {
            assert!(
                matches!(Tag::parse(bad), Err(TagError::Format(_))),
                "{bad:?} should not parse"
            );
        }
    }

    #[test]
    fn numbers_out_of_range_are_refused() {
        for bad in [
            "v0.1.0-alpha.0",
            "v0.1.0-alpha.33",
            "v0.1.0-beta.33",
            "v0.1.0-rc.33",
            "v0.1.0-rc.300",
            "v0.100.0",
            "v0.1.100",
            "v256.0.0",
        ] {
            assert!(
                matches!(Tag::parse(bad), Err(TagError::Range(_))),
                "{bad:?} should be out of range"
            );
        }
        assert_eq!(tag("v0.1.0-beta.32").stage, Stage::Beta(32));
        assert_eq!(tag("v255.99.99").build(), 255_999_999);
    }

    #[test]
    fn builds_follow_the_lifecycle() {
        let ordered = [
            "v0.1.0-alpha.1",
            "v0.1.0-alpha.2",
            "v0.1.0-alpha.10",
            "v0.1.0-alpha.32",
            "v0.1.0-beta.1",
            "v0.1.0-beta.32",
            "v0.1.0-rc.1",
            "v0.1.0-rc.32",
            "v0.1.0",
            "v0.1.1-alpha.1",
            "v0.1.1",
            "v0.2.0-beta.1",
            "v0.99.99",
            "v1.0.0-alpha.1",
            "v1.0.0",
        ];
        for pair in ordered.windows(2) {
            let (a, b) = (tag(pair[0]), tag(pair[1]));
            assert!(a < b && a.build() < b.build(), "{} < {}", pair[0], pair[1]);
            assert_ne!(a.msi_version(), b.msi_version());
        }
    }

    #[test]
    fn the_previous_tag_is_the_latest_earlier_release_tag() {
        let tags = [
            "v0.1.0-alpha.1",
            "v0.1.0-alpha.10",
            "v0.1.0-alpha.2",
            "v0.1.0-beta.1",
            "not-a-release",
            "v0.1.0-rc.1",
            "v0.1.0",
            "v0.2.0-alpha.1",
        ];
        let before = |name: &str| previous(&tag(name), tags).map(|t| t.name());
        assert_eq!(before("v0.1.0-alpha.2").as_deref(), Some("v0.1.0-alpha.1"));
        assert_eq!(before("v0.1.0-beta.1").as_deref(), Some("v0.1.0-alpha.10"));
        assert_eq!(before("v0.1.0-beta.2").as_deref(), Some("v0.1.0-beta.1"));
        assert_eq!(before("v0.1.0").as_deref(), Some("v0.1.0-rc.1"));
        assert_eq!(before("v0.1.1-alpha.1").as_deref(), Some("v0.1.0"));
        assert_eq!(before("v0.2.0-alpha.1").as_deref(), Some("v0.1.0"));
        assert_eq!(before("v0.1.0-alpha.1"), None);
        assert_eq!(previous(&tag("v1.0.0"), []), None);
    }

    #[test]
    fn the_env_lines_carry_every_value() {
        let lines = env_lines(&tag("v0.1.0-alpha.2"), Some(&tag("v0.1.0-alpha.1")));
        assert_eq!(
            lines,
            [
                "OPENSECOND_VERSION=0.1.0-alpha.2",
                "OPENSECOND_BUILD=10002",
                "OPENSECOND_CHANNEL=alpha",
                "OPENSECOND_PRERELEASE=true",
                "OPENSECOND_MSI_VERSION=0.1.2",
                "OPENSECOND_PREVIOUS_TAG=v0.1.0-alpha.1",
                "OPENSECOND_TITLE=OpenSecond 0.1.0 alpha 2",
            ]
        );
        let first = env_lines(&tag("v0.1.0"), None);
        assert_eq!(first[2], "OPENSECOND_CHANNEL=stable");
        assert_eq!(first[3], "OPENSECOND_PRERELEASE=false");
        assert_eq!(first[5], "OPENSECOND_PREVIOUS_TAG=");
        assert_eq!(first[6], "OPENSECOND_TITLE=OpenSecond 0.1.0");
    }
}

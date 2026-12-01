//! Which releases a copy follows: Alpha (every release, the newest build winning), Beta
//! (betas, release candidates and finals) or Stable (finals only). A release's channel comes from
//! its tag's suffix ([`Stage`]); a release candidate counts as a beta. A copy that hasn't chosen
//! follows its own stage's channel, and a development build the product's
//! ([`crate::brand::PRODUCT_STAGE`]): Alpha for now. Moving to a later channel never goes back a
//! build: the copy waits for a release on it newer than itself.

use serde::{Deserialize, Serialize};

use super::tag::Stage;
use super::version::Running;

/// The releases a copy follows, earliest first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Channel {
    /// Every release, first.
    Alpha,
    /// Betas, release candidates and finals. A copy that followed release candidates follows
    /// this one.
    #[serde(alias = "rc")]
    Beta,
    /// Finals.
    Stable,
}

impl Channel {
    /// Every channel, earliest first.
    pub(crate) const ALL: [Self; 3] = [Self::Alpha, Self::Beta, Self::Stable];

    /// The channel of a copy that hasn't chosen one: its own stage's, or for a development
    /// build the product's.
    #[must_use]
    pub(crate) fn default_for(running: Running) -> Self {
        let stage = if running.build.is_some() {
            running.stage()
        } else {
            crate::brand::PRODUCT_STAGE
        };
        Self::of(stage)
    }

    /// The channel a release of `stage` belongs to.
    #[must_use]
    pub(crate) fn of(stage: Stage) -> Self {
        match stage {
            Stage::Alpha => Self::Alpha,
            Stage::Beta | Stage::Candidate => Self::Beta,
            Stage::Final => Self::Stable,
        }
    }

    /// Its name, as Settings shows it.
    #[must_use]
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Alpha => "Alpha",
            Self::Beta => "Beta",
            Self::Stable => "Stable",
        }
    }

    /// Its lowercase slug in static release feed URLs (`alpha`, `beta` or `stable`).
    #[must_use]
    pub(crate) fn slug(self) -> &'static str {
        match self {
            Self::Alpha => "alpha",
            Self::Beta => "beta",
            Self::Stable => "stable",
        }
    }

    /// Its one line under the choice.
    #[must_use]
    pub(crate) fn line(self) -> &'static str {
        match self {
            Self::Alpha => "every new build, first",
            Self::Beta => "steadier previews",
            Self::Stable => "finished releases",
        }
    }

    /// Whether a release of `stage` is on this channel.
    #[must_use]
    pub(crate) fn takes(self, stage: Stage) -> bool {
        Self::of(stage) >= self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_follows_its_own_stage_and_a_development_build_the_products() {
        let alpha = Running::from_parts("0.1.0-alpha.1", Some("10001"));
        let beta = Running::from_parts("0.1.0-beta.1", Some("10033"));
        let rc = Running::from_parts("0.1.0-rc.1", Some("10065"));
        let stable = Running::from_parts("0.1.0", Some("10099"));
        let dev = Running::from_parts("0.1.0", None);
        assert_eq!(Channel::default_for(alpha), Channel::Alpha);
        assert_eq!(Channel::default_for(beta), Channel::Beta);
        assert_eq!(Channel::default_for(rc), Channel::Beta);
        assert_eq!(Channel::default_for(stable), Channel::Stable);
        assert_eq!(
            Channel::default_for(dev),
            Channel::of(crate::brand::PRODUCT_STAGE)
        );
        assert_eq!(Channel::default_for(dev), Channel::Alpha, "for now");
    }

    #[test]
    fn alpha_takes_everything_beta_takes_betas_and_up_stable_takes_finals() {
        use Stage::{Alpha, Beta, Candidate, Final};
        let takes = |channel: Channel| {
            [Alpha, Beta, Candidate, Final]
                .into_iter()
                .filter(|stage| channel.takes(*stage))
                .collect::<Vec<_>>()
        };
        assert_eq!(takes(Channel::Alpha), [Alpha, Beta, Candidate, Final]);
        assert_eq!(takes(Channel::Beta), [Beta, Candidate, Final]);
        assert_eq!(takes(Channel::Stable), [Final]);
    }

    #[test]
    fn it_is_kept_by_a_short_name_and_release_candidates_became_beta() {
        for (channel, kept) in [
            (Channel::Alpha, r#""alpha""#),
            (Channel::Beta, r#""beta""#),
            (Channel::Stable, r#""stable""#),
        ] {
            assert_eq!(serde_json::to_string(&channel).unwrap(), kept);
            assert_eq!(serde_json::from_str::<Channel>(kept).unwrap(), channel);
        }
        assert_eq!(
            serde_json::from_str::<Channel>(r#""rc""#).unwrap(),
            Channel::Beta,
            "a copy that followed release candidates follows Beta"
        );
        assert_eq!(Channel::Alpha.slug(), "alpha");
        assert_eq!(Channel::Beta.slug(), "beta");
        assert_eq!(Channel::Stable.slug(), "stable");
    }
}

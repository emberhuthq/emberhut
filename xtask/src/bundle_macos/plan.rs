//! Shared build profiles and signing/notarization configuration for macOS releases and helpers.

use std::fmt;
use std::path::PathBuf;

/// The cargo profile used when building helper and server binaries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BuildProfile {
    /// `--profile release`, the default.
    Release,
    /// `--profile dist`, the workspace's size-first profile for shipped builds.
    Dist,
}

impl BuildProfile {
    /// The profile's name, as `cargo --profile` takes it and as its output directory is named.
    #[must_use]
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Release => "release",
            Self::Dist => "dist",
        }
    }
}

impl fmt::Display for BuildProfile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.name())
    }
}

/// How an application or tool binary is code signed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Signing {
    /// An ad hoc signature (`codesign --sign -`): runs on the Mac that built it.
    AdHoc,
    /// A signing identity from the keychain, such as a Developer ID Application certificate.
    Identity(String),
}

impl Signing {
    /// The value `codesign --sign` takes for this signing mode.
    #[must_use]
    pub(crate) fn codesign_identity(&self) -> &str {
        match self {
            Self::AdHoc => "-",
            Self::Identity(identity) => identity,
        }
    }
}

/// Notarization through `xcrun notarytool`, and the App Store Connect credentials it uses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Notarization {
    /// A notarytool keychain profile holding the credentials.
    Profile {
        /// The profile's name.
        keychain_profile: String,
    },
    /// An App Store Connect API key, read in place by notarytool (never copied).
    ApiKey {
        /// The `AuthKey_<id>.p8` file.
        key: PathBuf,
        /// The key's id.
        key_id: String,
        /// The issuer id of the team's keys.
        issuer: String,
    },
}

/// The macOS targets joined for the universal server binary.
pub(crate) const UNIVERSAL_TARGETS: [&str; 2] = ["aarch64-apple-darwin", "x86_64-apple-darwin"];

/// Shared signing and parallelism configuration passed through `release::mac` and `release::tools`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BundlePlan {
    /// How many compile jobs cargo may run at once.
    pub(crate) jobs: u16,
    /// How binaries and archives are code signed.
    pub(crate) signing: Signing,
    /// Optional App Store Connect notarization credentials.
    pub(crate) notarization: Option<Notarization>,
}

#[cfg(test)]
mod tests {
    use super::{BuildProfile, Signing};

    #[test]
    fn profiles_are_named_as_cargo_names_them() {
        assert_eq!(BuildProfile::Release.name(), "release");
        assert_eq!(BuildProfile::Dist.name(), "dist");
        assert_eq!(BuildProfile::Dist.to_string(), "dist");
    }

    #[test]
    fn ad_hoc_signing_is_a_dash() {
        assert_eq!(Signing::AdHoc.codesign_identity(), "-");
        assert_eq!(
            Signing::Identity("Example".into()).codesign_identity(),
            "Example"
        );
    }
}

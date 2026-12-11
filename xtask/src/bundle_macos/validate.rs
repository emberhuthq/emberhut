//! Option validation for macOS signing and notarization flags.

use std::fmt;
use std::path::Path;

use crate::bundle_macos::plan::{Notarization, Signing};

/// An invalid combination of macOS signing or notarization options.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FlagError {
    /// `--sign` (or `OPENSECOND_SIGN_IDENTITY`) was given but empty.
    EmptyIdentity,
    /// Notarization requires a real Developer ID identity, not ad hoc `-`.
    NotarizeNeedsIdentity,
    /// Notarization requires either a keychain profile or an App Store Connect API key.
    NotarizeNeedsProfile,
    /// `--notary-key` requires both `--notary-key-id` and `--notary-issuer`.
    NotaryKeyIncomplete,
}

impl fmt::Display for FlagError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::EmptyIdentity => {
                "the signing identity (--sign or OPENSECOND_SIGN_IDENTITY) is empty"
            }
            Self::NotarizeNeedsIdentity => {
                "notarization needs a Developer ID signing identity (--sign or \
                 OPENSECOND_SIGN_IDENTITY); Apple does not notarize ad hoc signatures"
            }
            Self::NotarizeNeedsProfile => {
                "notarization needs a notarytool keychain profile (--keychain-profile or \
                 OPENSECOND_NOTARY_PROFILE) or an App Store Connect API key (--notary-key)"
            }
            Self::NotaryKeyIncomplete => {
                "--notary-key needs --notary-key-id and --notary-issuer (or \
                 OPENSECOND_NOTARY_KEY_ID and OPENSECOND_NOTARY_ISSUER)"
            }
        })
    }
}

impl std::error::Error for FlagError {}

/// Parses `--sign` (or `OPENSECOND_SIGN_IDENTITY`): ad hoc without one or with `-`.
///
/// # Errors
///
/// [`FlagError::EmptyIdentity`] for an empty string.
pub(crate) fn signing(sign: Option<&str>) -> Result<Signing, FlagError> {
    match sign.map(str::trim) {
        None | Some("-") => Ok(Signing::AdHoc),
        Some("") => Err(FlagError::EmptyIdentity),
        Some(identity) => Ok(Signing::Identity(identity.to_owned())),
    }
}

/// `value` trimmed, unless empty.
fn filled(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

/// Resolves notarization credentials for a real `signing` identity.
///
/// # Errors
///
/// Fails when `signing` is ad hoc or credentials are missing/incomplete.
pub(crate) fn notarization(
    signing: &Signing,
    keychain_profile: Option<&str>,
    notary_key: Option<&Path>,
    notary_key_id: Option<&str>,
    notary_issuer: Option<&str>,
) -> Result<Notarization, FlagError> {
    if matches!(signing, Signing::AdHoc) {
        return Err(FlagError::NotarizeNeedsIdentity);
    }
    if let Some(key) = notary_key {
        return match (filled(notary_key_id), filled(notary_issuer)) {
            (Some(key_id), Some(issuer)) if !key.as_os_str().is_empty() => {
                Ok(Notarization::ApiKey {
                    key: key.to_path_buf(),
                    key_id: key_id.to_owned(),
                    issuer: issuer.to_owned(),
                })
            }
            _ => Err(FlagError::NotaryKeyIncomplete),
        };
    }
    match filled(keychain_profile) {
        None => Err(FlagError::NotarizeNeedsProfile),
        Some(profile) => Ok(Notarization::Profile {
            keychain_profile: profile.to_owned(),
        }),
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{FlagError, notarization, signing};
    use crate::bundle_macos::plan::{Notarization, Signing};

    #[test]
    fn signing_handles_absent_dash_empty_and_identity() {
        assert_eq!(signing(None).unwrap(), Signing::AdHoc);
        assert_eq!(signing(Some("-")).unwrap(), Signing::AdHoc);
        assert_eq!(signing(Some("  ")).unwrap_err(), FlagError::EmptyIdentity);
        assert_eq!(
            signing(Some("Developer ID Application: Example")).unwrap(),
            Signing::Identity("Developer ID Application: Example".into())
        );
    }

    #[test]
    fn notarization_requires_identity_and_credentials() {
        assert_eq!(
            notarization(&Signing::AdHoc, Some("p"), None, None, None).unwrap_err(),
            FlagError::NotarizeNeedsIdentity
        );
        let dev = Signing::Identity("Developer ID".into());
        assert_eq!(
            notarization(&dev, None, None, None, None).unwrap_err(),
            FlagError::NotarizeNeedsProfile
        );
        assert_eq!(
            notarization(&dev, Some("opensecond-notary"), None, None, None).unwrap(),
            Notarization::Profile {
                keychain_profile: "opensecond-notary".into()
            }
        );
        assert_eq!(
            notarization(&dev, None, Some(Path::new("/k.p8")), Some("ID"), Some(" ")).unwrap_err(),
            FlagError::NotaryKeyIncomplete
        );
        assert_eq!(
            notarization(
                &dev,
                None,
                Some(Path::new("/k.p8")),
                Some("ID"),
                Some("ISSUER")
            )
            .unwrap(),
            Notarization::ApiKey {
                key: "/k.p8".into(),
                key_id: "ID".into(),
                issuer: "ISSUER".into()
            }
        );
    }
}

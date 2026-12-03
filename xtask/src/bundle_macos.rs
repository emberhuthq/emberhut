//! Shared macOS signing, notarization, plist, and cargo-build helpers used by `bundle-hands`,
//! `release mac`, `release ios`, and `release tools`.

pub(crate) mod app;
pub(crate) mod build;
pub(crate) mod dmg;
pub(crate) mod ownership;
pub(crate) mod plan;
pub(crate) mod plist;
pub(crate) mod sign;
pub(crate) mod tool;
pub(crate) mod validate;
pub(crate) mod xml;

use anyhow::bail;

pub(crate) use self::app::Layout;

/// Fails off macOS, before anything runs.
///
/// # Errors
///
/// Fails when not on macOS.
pub(crate) fn require_macos(task: &str) -> anyhow::Result<()> {
    if !cfg!(target_os = "macos") {
        bail!(
            "{task} makes a macOS app bundle and needs macOS and its tools (codesign, \
             ditto, hdiutil, iconutil, lipo, sips, xcrun); this is {}",
            std::env::consts::OS
        );
    }
    Ok(())
}

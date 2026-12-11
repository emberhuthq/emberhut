//! Reading `CFBundleIdentifier` out of macOS `Info.plist` files.

use std::path::Path;
use std::process::Command;

use crate::bundle_macos::tool;
use crate::cmd;

/// The `CFBundleIdentifier` of the plist at `info_plist` (XML or binary), read with `plutil`;
/// `None` when `plutil` cannot read it.
///
/// # Errors
///
/// Fails only when `plutil` cannot be started.
pub(crate) fn read_identifier(info_plist: &Path) -> anyhow::Result<Option<String>> {
    let read = cmd::capture(
        Command::new(tool::PLUTIL)
            .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
            .arg(info_plist),
    )?;
    Ok(identifier_from_plutil(read.status.success(), &read.stdout))
}

/// The identifier in `plutil`'s output: trimmed stdout when it succeeded and was non-empty.
fn identifier_from_plutil(succeeded: bool, stdout: &str) -> Option<String> {
    let identifier = stdout.trim();
    (succeeded && !identifier.is_empty()).then(|| identifier.to_owned())
}

#[cfg(test)]
mod tests {
    use super::identifier_from_plutil;

    #[test]
    fn plutil_answers_count_only_when_it_succeeds_with_output() {
        assert_eq!(
            identifier_from_plutil(true, "ai.opensecond.hands\n").as_deref(),
            Some("ai.opensecond.hands")
        );
        assert_eq!(identifier_from_plutil(true, "\n"), None);
        assert_eq!(identifier_from_plutil(false, "ai.opensecond.hands\n"), None);
    }
}

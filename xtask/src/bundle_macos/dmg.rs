//! Gatekeeper checks and desktop session detection for macOS disk images.

use std::path::Path;
use std::process::Command;

use crate::bundle_macos::tool;
use crate::cmd;

/// The Gatekeeper check of a notarized disk image, as a browser download would get it.
#[must_use]
pub(crate) fn spctl_open_command(dmg: &Path) -> Command {
    let mut command = Command::new(tool::SPCTL);
    command
        .args([
            "-a",
            "-t",
            "open",
            "--context",
            "context:primary-signature",
            "-v",
        ])
        .arg(dmg);
    command
}

/// Whether `managername` names a logged-in desktop session.
#[must_use]
pub(crate) fn is_desktop_session(managername: &str) -> bool {
    managername.trim() == "Aqua"
}

/// Whether this runs in a logged-in desktop session (`Aqua`), where Gatekeeper checks can run.
#[must_use]
pub(crate) fn gui_session() -> bool {
    cmd::capture(Command::new(tool::LAUNCHCTL).arg("managername"))
        .is_ok_and(|out| out.status.success() && is_desktop_session(&out.stdout))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{is_desktop_session, spctl_open_command};
    use crate::cmd::describe;

    #[test]
    fn gatekeeper_checks_the_disk_image_as_a_download() {
        assert_eq!(
            describe(&spctl_open_command(Path::new("E.dmg"))),
            "/usr/sbin/spctl -a -t open --context context:primary-signature -v E.dmg"
        );
    }

    #[test]
    fn only_aqua_is_a_desktop_session() {
        assert!(is_desktop_session("Aqua\n"));
        assert!(!is_desktop_session("Background\n"));
        assert!(!is_desktop_session("StandardIO"));
        assert!(!is_desktop_session(""));
    }
}

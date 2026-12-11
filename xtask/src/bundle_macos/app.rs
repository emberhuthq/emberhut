//! Shared macOS release naming and workspace target/bundle directories.

use std::path::{Path, PathBuf};

use crate::workspace::Workspace;

/// The product display name shown in Finder, disk images, and installer artifacts.
pub(crate) const DISPLAY_NAME: &str = "OpenSecond";
/// The cargo package of the hut, the server packaged beside the app.
pub(crate) const SERVER_PACKAGE: &str = "opensecond-server";
/// The hut's binary executable name.
pub(crate) const SERVER_EXECUTABLE: &str = "opensecond-server";

/// The paths macOS packaging reads and writes inside the workspace and its target directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Layout {
    workspace: Workspace,
}

impl Layout {
    /// Creates a layout anchored in `workspace`.
    #[must_use]
    pub(crate) fn new(workspace: Workspace) -> Self {
        Self { workspace }
    }

    /// The workspace root.
    #[must_use]
    pub(crate) fn root(&self) -> &Path {
        self.workspace.root()
    }

    /// Cargo's target directory.
    #[must_use]
    pub(crate) fn target(&self) -> &Path {
        self.workspace.target()
    }

    /// The scratch/output directory for macOS release packaging under `target/bundle`.
    #[must_use]
    pub(crate) fn out_dir(&self) -> PathBuf {
        self.target().join("bundle")
    }

    /// The notary service's last answer, kept for reading after a failure.
    #[must_use]
    pub(crate) fn notary_log(&self) -> PathBuf {
        self.out_dir().join("notary-log.txt")
    }

    /// Where joined universal binaries go: `<target>/universal-apple-darwin/<profile>`.
    #[must_use]
    pub(crate) fn universal_dir(&self, profile: &str) -> PathBuf {
        self.target().join("universal-apple-darwin").join(profile)
    }

    /// The scratch folder the standalone server is signed and packed in.
    #[must_use]
    pub(crate) fn server_dir(&self) -> PathBuf {
        self.out_dir().join("server")
    }
}

/// The disk image file name: `OpenSecond-<version>-macos-<arch>.dmg`.
#[must_use]
pub(crate) fn dmg_name(version: &str, arch: &str) -> String {
    format!("{DISPLAY_NAME}-{version}-macos-{arch}.dmg")
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{Layout, dmg_name};
    use crate::workspace::Workspace;

    fn layout() -> Layout {
        Layout::new(Workspace::new(
            "/work/opensecond".into(),
            "/work/opensecond/target".into(),
        ))
    }

    #[test]
    fn disk_image_names_and_paths_match_release_layout() {
        assert_eq!(
            dmg_name("0.1.0-alpha.1", "arm64"),
            "OpenSecond-0.1.0-alpha.1-macos-arm64.dmg"
        );
        assert_eq!(
            dmg_name("0.1.0-alpha.1", "x64"),
            "OpenSecond-0.1.0-alpha.1-macos-x64.dmg"
        );
        let layout = layout();
        assert_eq!(
            layout.universal_dir("dist"),
            Path::new("/work/opensecond/target/universal-apple-darwin/dist")
        );
        assert_eq!(
            layout.server_dir(),
            Path::new("/work/opensecond/target/bundle/server")
        );
    }
}

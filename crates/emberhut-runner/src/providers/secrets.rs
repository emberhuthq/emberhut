//! The runner's secret store: each secret of its provider instances (an API key, a sensitive
//! environment variable) in its own file in the runner's secrets folder, named by its store key.
//!
//! The folder is owner-only (0700) and each file too (0600): a file is written whole under a
//! temporary name that no key can have, made with its mode from the start, then renamed over
//! the key's, so no secret is ever readable by anyone else, even for a moment, and a reader
//! never sees half of one. Keys are checked with
//! [`store_key_ok`](emberhut_core::providers::secrets::store_key_ok), so a key never names a
//! file outside the folder.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use emberhut_core::providers::secrets::{SecretStore, store_key_ok};

/// Why a secret couldn't be read, written or removed.
#[derive(Debug, thiserror::Error)]
pub enum SecretError {
    /// The key isn't one a store takes.
    #[error("{0} is not a secret key")]
    BadKey(String),
    /// The file system refused.
    #[error("cannot {what} the secret {key}: {source}")]
    Io {
        /// What was being done.
        what: &'static str,
        /// The key.
        key: String,
        /// Why.
        #[source]
        source: std::io::Error,
    },
}

/// The secrets folder of one runner.
#[derive(Debug, Clone)]
pub struct FileSecretStore {
    dir: PathBuf,
}

/// Tells apart the temporary files of writes under way at once.
static WRITES: AtomicU64 = AtomicU64::new(0);

impl FileSecretStore {
    /// The store in `dir` (made, owner-only, on the first write).
    #[must_use]
    pub const fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// Its folder.
    #[must_use]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The file of `key`.
    ///
    /// # Errors
    /// The key isn't one a store takes.
    pub fn path(&self, key: &str) -> Result<PathBuf, SecretError> {
        if store_key_ok(key) {
            Ok(self.dir.join(key))
        } else {
            Err(SecretError::BadKey(key.to_owned()))
        }
    }

    /// Makes the folder, owner-only.
    fn ensure_dir(&self) -> std::io::Result<()> {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        b.create(&self.dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = std::fs::metadata(&self.dir)?.permissions().mode();
            if mode & 0o077 != 0 {
                std::fs::set_permissions(&self.dir, std::fs::Permissions::from_mode(0o700))?;
            }
        }
        Ok(())
    }
}

impl SecretStore for FileSecretStore {
    type Error = SecretError;

    fn get(&self, key: &str) -> Result<Option<String>, SecretError> {
        let path = self.path(key)?;
        match std::fs::read_to_string(&path) {
            // A file written by hand may end with a line break that isn't part of the secret.
            Ok(text) => Ok(Some(text.trim_end_matches(['\n', '\r']).to_owned())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(source) => Err(SecretError::Io {
                what: "read",
                key: key.to_owned(),
                source,
            }),
        }
    }

    fn put(&self, key: &str, value: &str) -> Result<(), SecretError> {
        let path = self.path(key)?;
        let fail = |source| SecretError::Io {
            what: "write",
            key: key.to_owned(),
            source,
        };
        self.ensure_dir().map_err(fail)?;
        // A key never starts with `.`, so no key names a temporary file.
        let tmp = self.dir.join(format!(
            ".{key}.{}-{}.tmp",
            std::process::id(),
            WRITES.fetch_add(1, Ordering::Relaxed)
        ));
        let written = (|| {
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            let mut f = options.open(&tmp)?;
            f.write_all(value.as_bytes())?;
            f.sync_all()?;
            drop(f);
            std::fs::rename(&tmp, &path)
        })();
        if written.is_err() {
            drop(std::fs::remove_file(&tmp));
        }
        written.map_err(fail)
    }

    fn remove(&self, key: &str) -> Result<(), SecretError> {
        let path = self.path(key)?;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(source) => Err(SecretError::Io {
                what: "remove",
                key: key.to_owned(),
                source,
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use emberhut_core::providers::SecretOp;

    use super::*;

    #[test]
    fn a_secret_is_written_read_and_removed() {
        let d = tempfile::tempdir().unwrap();
        let s = FileSecretStore::new(d.path().join("secrets"));
        assert_eq!(s.get("provider.a.apiKey").unwrap(), None);
        s.put("provider.a.apiKey", "sk-ant-0123456789abcdef")
            .unwrap();
        assert_eq!(
            s.get("provider.a.apiKey").unwrap().as_deref(),
            Some("sk-ant-0123456789abcdef")
        );
        s.put("provider.a.apiKey", "another").unwrap();
        assert_eq!(
            s.get("provider.a.apiKey").unwrap().as_deref(),
            Some("another")
        );
        s.apply(&[SecretOp::Remove("provider.a.apiKey".to_owned())])
            .unwrap();
        assert_eq!(s.get("provider.a.apiKey").unwrap(), None);
        s.remove("provider.a.apiKey").unwrap();
        let left: Vec<_> = std::fs::read_dir(s.dir()).unwrap().collect();
        assert_eq!(left.len(), 0, "no temporary file is left behind");
    }

    #[test]
    fn a_key_that_isnt_a_file_name_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let s = FileSecretStore::new(d.path().join("secrets"));
        for bad in ["../x", ".hidden", "a/b", ""] {
            assert!(
                matches!(s.put(bad, "v"), Err(SecretError::BadKey(_))),
                "{bad}"
            );
            assert!(matches!(s.get(bad), Err(SecretError::BadKey(_))), "{bad}");
        }
        assert!(!d.path().join("x").exists());
    }

    #[test]
    fn a_hand_written_file_reads_without_its_line_break() {
        let d = tempfile::tempdir().unwrap();
        let s = FileSecretStore::new(d.path().to_path_buf());
        std::fs::write(d.path().join("key"), "value\n").unwrap();
        assert_eq!(s.get("key").unwrap().as_deref(), Some("value"));
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_and_each_file_are_the_owners_only() {
        use std::os::unix::fs::PermissionsExt as _;
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("secrets");
        // A folder made by someone else, open to all, is closed on the first write.
        std::fs::create_dir(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        let s = FileSecretStore::new(dir.clone());
        s.put("provider.a.env.KEY", "v").unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&dir.join("provider.a.env.KEY")), 0o600);
        s.put("provider.a.env.KEY", "w").unwrap();
        assert_eq!(mode(&dir.join("provider.a.env.KEY")), 0o600);
        let fresh = FileSecretStore::new(d.path().join("fresh"));
        fresh.put("k", "v").unwrap();
        assert_eq!(mode(&d.path().join("fresh")), 0o700);
    }
}

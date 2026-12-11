//! The runner sessions' token: the bearer every runner session calls `POST`
//! [`opensecond_api::paths::MCP_RUNNER`] with, a task's plan and the task and nothing else.
//!
//! One token for the server, made the first time the runners' shared MCP list hands it out
//! (`GET /api/runner/mcp`, which only a runner's own token reaches), and the same after. It
//! names no room and no task: which task a call may write is said by the session its request
//! names. Checked by its hash, never as text.
//!
//! A server with a secrets directory keeps it there ([`FILE`], owner-only) and reads it back
//! after a restart, so a session still running a turn it opened before the restart, and every
//! turn a runner opens before it next asks for the list (every 10 minutes), keeps reaching its
//! plan. Without one it lives in memory only, and a restart makes a new one.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use opensecond_core::{RandomError, RandomSource, SecretHash, Token};

/// The file in the secrets directory the token is kept in.
pub const FILE: &str = "runner-session-token";

/// The runner sessions' token. Cheap to clone; clones share the token.
#[derive(Clone, Debug)]
pub struct RunnerToken {
    random: Arc<dyn RandomSource>,
    /// Where it is kept across restarts; `None`: memory only.
    file: Option<PathBuf>,
    inner: Arc<Mutex<Option<Held>>>,
}

/// The token handed out, and its hash, which a presented token is checked against.
#[derive(Debug)]
struct Held {
    token: Token,
    hash: [u8; 32],
}

impl Held {
    fn of(token: Token) -> Self {
        Self {
            hash: *token.hash().as_bytes(),
            token,
        }
    }
}

impl RunnerToken {
    /// No token yet, kept in memory only; it gets its randomness from `random`.
    #[must_use]
    pub fn new(random: Arc<dyn RandomSource>) -> Self {
        Self {
            random,
            file: None,
            inner: Arc::default(),
        }
    }

    /// The token kept in `secrets_dir` ([`FILE`]): the one saved there, else one made the first
    /// time it is handed out and saved then.
    #[must_use]
    pub fn kept_in(random: Arc<dyn RandomSource>, secrets_dir: &Path) -> Self {
        Self {
            random,
            file: Some(secrets_dir.join(FILE)),
            inner: Arc::default(),
        }
    }

    /// The token, made now if there is none yet: what the runners' sessions send as
    /// `Authorization: Bearer <token>`. A new one that can't be saved is still handed out (and
    /// logged): it holds until the next restart, as before there was a file.
    ///
    /// # Errors
    ///
    /// [`RandomError`] when the new token's randomness fails.
    pub fn get(&self) -> Result<Token, RandomError> {
        let mut held = self.held();
        if let Some(held) = held.as_ref() {
            return Ok(held.token.clone());
        }
        let token = Token::generate(self.random.as_ref())?;
        if let Some(file) = &self.file
            && let Err(error) = save(file, &token)
        {
            tracing::error!(%error, file = %file.display(), "the runner sessions' token could not be kept; a restart will make a new one");
        }
        *held = Some(Held::of(token.clone()));
        Ok(token)
    }

    /// `presented` is the token (compared by hash, never as text).
    #[must_use]
    pub fn is(&self, presented: &str) -> bool {
        let hash = SecretHash::of(presented);
        self.held()
            .as_ref()
            .is_some_and(|held| &held.hash == hash.as_bytes())
    }

    /// The token held, after reading the kept one when none is held yet.
    fn held(&self) -> MutexGuard<'_, Option<Held>> {
        // Every change leaves the value whole, so a panic elsewhere left it usable.
        let mut held = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if held.is_none()
            && let Some(file) = &self.file
        {
            *held = load(file).map(Held::of);
        }
        held
    }
}

/// The token kept at `file`, if there is a whole one.
fn load(file: &Path) -> Option<Token> {
    match std::fs::read_to_string(file) {
        Ok(text) => {
            let token = Token::from_saved(&text);
            if token.is_none() {
                tracing::warn!(file = %file.display(), "the kept runner sessions' token isn't one; a new one replaces it");
            }
            token
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => {
            tracing::warn!(%error, file = %file.display(), "the kept runner sessions' token could not be read");
            None
        }
    }
}

/// Keeps `token` at `file`, readable by its owner only, written whole or not at all.
fn save(file: &Path, token: &Token) -> std::io::Result<()> {
    use std::io::Write as _;
    if let Some(dir) = file.parent() {
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(dir)?;
    }
    let part = file.with_extension("part");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut out = options.open(&part)?;
    out.write_all(token.as_str().as_bytes())?;
    out.sync_all()?;
    drop(out);
    std::fs::rename(&part, file)
}

#[cfg(test)]
mod tests {
    use opensecond_core::OsRandom;

    use super::*;

    #[test]
    fn the_token_is_made_once_and_only_it_is_known() {
        let token = RunnerToken::new(Arc::new(OsRandom));
        assert!(!token.is(""), "no token before one is handed out");
        let first = token.get().unwrap();
        assert_eq!(token.get().unwrap().as_str(), first.as_str());
        assert!(token.is(first.as_str()));
        assert!(!token.is("not the token"));
        let restarted = RunnerToken::new(Arc::new(OsRandom));
        let second = restarted.get().unwrap();
        assert_ne!(second.as_str(), first.as_str());
        assert!(
            !restarted.is(first.as_str()),
            "a memory-only token doesn't outlive its process"
        );
    }

    #[test]
    fn a_kept_token_outlives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = dir.path().join("secrets");
        let before = RunnerToken::kept_in(Arc::new(OsRandom), &secrets);
        assert!(!before.is(""), "no token before one is handed out");
        let first = before.get().unwrap();
        assert!(before.is(first.as_str()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = std::fs::metadata(secrets.join(FILE))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }

        // A restarted server knows it before handing anything out: a turn opened before the
        // restart calls in with it first.
        let after = RunnerToken::kept_in(Arc::new(OsRandom), &secrets);
        assert!(after.is(first.as_str()));
        assert_eq!(after.get().unwrap().as_str(), first.as_str());
        assert!(!after.is("not the token"));
    }

    #[test]
    fn a_spoilt_kept_token_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), "half a tok").unwrap();
        let token = RunnerToken::kept_in(Arc::new(OsRandom), dir.path());
        assert!(!token.is("half a tok"));
        let made = token.get().unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.path().join(FILE)).unwrap(),
            made.as_str()
        );
    }
}

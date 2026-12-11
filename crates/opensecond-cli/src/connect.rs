//! Which server a command talks to, and the client for it with its session kept where this
//! computer keeps it.

use std::fmt;
use std::time::Duration;

use opensecond_client::{Client, ClientConfig, Error, MemorySessionStore};

use crate::args::Global;
use crate::config::{Config, Dirs, Kept};
use crate::credentials::{self, CliStore, Keychain};
use crate::exit::CliError;
use crate::hut::Hut;

/// Makes the client for a server: the real one, or a test's fake.
type Open = dyn Fn(&ClientConfig, CliStore) -> Result<Box<dyn Hut>, Error> + Send + Sync;

/// What the commands get their server from: the CLI's folder, the keychain, and how a client
/// is made.
pub(crate) struct Connector {
    dirs: Dirs,
    keychain: Keychain,
    open: Box<Open>,
}

impl fmt::Debug for Connector {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Connector")
            .field("dirs", &self.dirs)
            .finish_non_exhaustive()
    }
}

impl Connector {
    /// Real clients, with sessions in `dirs` or `keychain`.
    pub(crate) fn new(dirs: Dirs, keychain: Keychain) -> Self {
        Self::with_open(dirs, keychain, |config, store| {
            Ok(Box::new(Client::new(config, store)?) as Box<dyn Hut>)
        })
    }

    /// Clients that `open` makes (tests).
    pub(crate) fn with_open(
        dirs: Dirs,
        keychain: Keychain,
        open: impl Fn(&ClientConfig, CliStore) -> Result<Box<dyn Hut>, Error> + Send + Sync + 'static,
    ) -> Self {
        Self {
            dirs,
            keychain,
            open: Box::new(open),
        }
    }

    /// The CLI's folder.
    pub(crate) fn dirs(&self) -> &Dirs {
        &self.dirs
    }

    /// The keychain.
    pub(crate) fn keychain(&self) -> &Keychain {
        &self.keychain
    }

    /// The saved settings.
    pub(crate) fn config(&self) -> Result<Config, CliError> {
        self.dirs.load()
    }

    /// The server a command is for: `--server`, else the one this computer signed in to.
    pub(crate) fn server(global: &Global, config: &Config) -> Result<String, CliError> {
        global
            .server
            .clone()
            .or_else(|| config.server.clone())
            .map(|server| server.trim_end_matches('/').to_owned())
            .ok_or_else(CliError::sign_in)
    }

    /// Where the session for `server` is kept: as saved for the server signed in to; else in
    /// the keychain when it holds one for it, else in a file.
    pub(crate) fn kept_for(&self, server: &str, config: &Config) -> Kept {
        if config.server.as_deref() == Some(server) {
            return config.credentials;
        }
        if self.keychain.answers(server)
            && credentials::store(&self.dirs, &self.keychain, server, Kept::Keychain).has_session()
        {
            Kept::Keychain
        } else {
            Kept::File
        }
    }

    /// A client for `server`, its session kept as `kept`.
    pub(crate) fn open(&self, server: &str, kept: Kept) -> Result<Box<dyn Hut>, CliError> {
        if kept == Kept::File {
            self.dirs.make()?;
        }
        let store = credentials::store(&self.dirs, &self.keychain, server, kept);
        self.open_with(server, store)
    }

    /// A client to look at `server` with: its session when this computer holds one, else one
    /// kept nowhere, so a look at a server this computer isn't signed in to leaves nothing here.
    pub(crate) fn look(&self, server: &str, kept: Kept) -> Result<Box<dyn Hut>, CliError> {
        if credentials::store(&self.dirs, &self.keychain, server, kept).has_session() {
            self.open(server, kept)
        } else {
            self.open_with(server, CliStore::Memory(MemorySessionStore::new()))
        }
    }

    /// A client for `server` with its session in `store`.
    fn open_with(&self, server: &str, store: CliStore) -> Result<Box<dyn Hut>, CliError> {
        let config = ClientConfig::new(server)
            .map_err(|bad| {
                CliError::usage(format!("{server} isn't a server address: {}", bad.reason()))
                    .with_fix("Give it as https://host[:port] (or http:// on your own network).")
            })?
            .with_device(device_name(), device_model())
            .with_connect_timeout(Duration::from_secs(5));
        (self.open)(&config, store).map_err(|error| {
            CliError::failed(format!("couldn't open this computer's session: {error}"))
                .with_fix("Run `opensecond logout --here`, then `opensecond login`.")
        })
    }

    /// The client for this command's server, signed in.
    pub(crate) fn signed_in(&self, global: &Global) -> Result<Box<dyn Hut>, CliError> {
        let config = self.config()?;
        let server = Self::server(global, &config)?;
        let kept = self.kept_for(&server, &config);
        // A server with no session here needs no client: opening one would start an install.
        if !credentials::store(&self.dirs, &self.keychain, &server, kept).has_session() {
            return Err(CliError::sign_in());
        }
        let hut = self.open(&server, kept)?;
        if !hut.is_signed_in() {
            return Err(CliError::sign_in());
        }
        Ok(hut)
    }
}

impl CliStore {
    /// Whether it holds a signed-in session.
    fn has_session(&self) -> bool {
        use opensecond_client::SessionStore as _;
        self.load().ok().flatten().is_some_and(|s| s.is_signed_in())
    }
}

/// This device's name on the server's device list: the CLI and the computer it runs on.
fn device_name() -> String {
    match computer_name() {
        Some(name) => format!("Terminal on {name}"),
        None => "Terminal".to_owned(),
    }
}

/// This device's model on the device list: the CLI's version and the platform.
fn device_model() -> String {
    format!(
        "opensecond CLI {} ({} {})",
        crate::commands::version::VERSION,
        std::env::consts::OS,
        std::env::consts::ARCH
    )
}

/// The computer's name, when it has one.
fn computer_name() -> Option<String> {
    #[cfg(unix)]
    let name = Some(
        rustix::system::uname()
            .nodename()
            .to_string_lossy()
            .into_owned(),
    );
    #[cfg(not(unix))]
    let name = std::env::var("COMPUTERNAME").ok();
    name.map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
}

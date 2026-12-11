//! How a command ends: its exit code, and an error's words and fix.

use std::fmt;

use opensecond_client::Error;

/// A command's exit code. Scripts test these, so they never change meaning.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Exit {
    /// It worked (and `doctor` found nothing wrong).
    Ok,
    /// It failed: the server refused, or `doctor` found a problem.
    Failed,
    /// The command line is wrong.
    Usage,
    /// This computer isn't signed in to the server (or no longer is).
    SignIn,
    /// The server can't be reached.
    Unreachable,
    /// What was asked for isn't there: a task, a hut or a room.
    NotFound,
}

impl Exit {
    /// The process's exit code.
    pub(crate) const fn code(self) -> u8 {
        match self {
            Self::Ok => 0,
            Self::Failed => 1,
            Self::Usage => 2,
            Self::SignIn => 3,
            Self::Unreachable => 4,
            Self::NotFound => 5,
        }
    }

    /// Its name in `--json` errors.
    pub(crate) const fn word(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Failed => "failed",
            Self::Usage => "usage",
            Self::SignIn => "signIn",
            Self::Unreachable => "unreachable",
            Self::NotFound => "notFound",
        }
    }
}

/// Why a command failed: what to tell the person, what to do about it, and the exit code.
#[derive(Debug)]
pub(crate) struct CliError {
    exit: Exit,
    message: String,
    fix: Option<String>,
}

impl CliError {
    /// A failure with its exit code.
    pub(crate) fn new(exit: Exit, message: impl Into<String>) -> Self {
        Self {
            exit,
            message: message.into(),
            fix: None,
        }
    }

    /// A plain failure ([`Exit::Failed`]).
    pub(crate) fn failed(message: impl Into<String>) -> Self {
        Self::new(Exit::Failed, message)
    }

    /// A wrong command line ([`Exit::Usage`]).
    pub(crate) fn usage(message: impl Into<String>) -> Self {
        Self::new(Exit::Usage, message)
    }

    /// Not signed in, with the fix.
    pub(crate) fn sign_in() -> Self {
        Self::new(Exit::SignIn, "This computer isn't signed in to a hut.")
            .with_fix("Run `opensecond login`, or `opensecond pair CODE --server URL` in a script.")
    }

    /// The same error with what to do about it.
    #[must_use]
    pub(crate) fn with_fix(mut self, fix: impl Into<String>) -> Self {
        self.fix = Some(fix.into());
        self
    }

    /// Its exit code.
    pub(crate) fn exit(&self) -> Exit {
        self.exit
    }

    /// What went wrong.
    pub(crate) fn message(&self) -> &str {
        &self.message
    }

    /// What to do about it.
    pub(crate) fn fix(&self) -> Option<&str> {
        self.fix.as_deref()
    }

    /// A client error, said for the server at `server`.
    pub(crate) fn from_client(error: &Error, server: &str) -> Self {
        match error {
            Error::SignInRequired => Self::new(
                Exit::SignIn,
                format!("{server} wants this computer signed in again."),
            )
            .with_fix("Run `opensecond login` (the session ended, or this device was signed out)."),
            Error::Network(network) => {
                let words = network.to_string();
                let fix = if looks_like_tls(&words) {
                    "The server's certificate isn't one this computer trusts: check the address, \
                     or give the server a certificate from a public authority."
                } else {
                    "Check the address and that the server runs (`opensecond-server serve` on its \
                     computer), or run `opensecond doctor`."
                };
                Self::new(Exit::Unreachable, format!("Can't reach {server}: {words}")).with_fix(fix)
            }
            Error::Status {
                status: 404,
                message,
            } => Self::new(
                Exit::NotFound,
                message.clone().unwrap_or_else(|| "Not found.".to_owned()),
            ),
            other => Self::failed(match other.status() {
                Some(status) => format!("{server} refused ({status}): {other}"),
                None => other.to_string(),
            }),
        }
    }
}

/// Whether a network error's words are about TLS (a certificate or the handshake).
pub(crate) fn looks_like_tls(words: &str) -> bool {
    let words = words.to_ascii_lowercase();
    ["certificate", "tls", "handshake", "unknownissuer", "x509"]
        .iter()
        .any(|word| words.contains(word))
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for CliError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_keep_their_numbers() {
        let codes: Vec<u8> = [
            Exit::Ok,
            Exit::Failed,
            Exit::Usage,
            Exit::SignIn,
            Exit::Unreachable,
            Exit::NotFound,
        ]
        .iter()
        .map(|exit| exit.code())
        .collect();
        assert_eq!(codes, [0, 1, 2, 3, 4, 5]);
    }

    #[test]
    fn a_sign_in_the_server_asks_for_exits_with_three() {
        let error = CliError::from_client(&Error::SignInRequired, "https://hut.example.com");
        assert_eq!(error.exit(), Exit::SignIn);
        assert!(error.fix().unwrap().contains("opensecond login"));
    }

    #[test]
    fn a_missing_thing_exits_with_five_and_other_refusals_with_one() {
        let missing = Error::Status {
            status: 404,
            message: Some("No such task.".to_owned()),
        };
        let error = CliError::from_client(&missing, "s");
        assert_eq!(
            (error.exit(), error.message()),
            (Exit::NotFound, "No such task.")
        );
        let refused = Error::Status {
            status: 400,
            message: Some("bad".to_owned()),
        };
        assert_eq!(CliError::from_client(&refused, "s").exit(), Exit::Failed);
    }

    #[test]
    fn tls_words_are_told_apart() {
        assert!(looks_like_tls("invalid peer certificate: UnknownIssuer"));
        assert!(!looks_like_tls("connection refused"));
    }
}

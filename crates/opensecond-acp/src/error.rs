//! What can go wrong talking to an agent.

use std::process::ExitStatus;
use std::time::Duration;

use serde_json::Value;

/// JSON-RPC's code for a method the receiver doesn't have.
pub const METHOD_NOT_FOUND: i64 = -32601;
/// JSON-RPC's code for a request whose parameters the receiver can't take.
pub const INVALID_PARAMS: i64 = -32602;
/// JSON-RPC's code for a failure inside the receiver.
pub const INTERNAL_ERROR: i64 = -32603;
/// ACP's code for a request the agent won't take before the client signs in (`auth_required`).
pub const AUTH_REQUIRED: i64 = -32000;

/// A failure talking to an agent.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum Error {
    /// The agent's command didn't start.
    #[error("cannot start {command}: {source}")]
    Spawn {
        /// The command, as it was given.
        command: String,
        /// Why it didn't start.
        #[source]
        source: std::io::Error,
    },
    /// Writing to the agent failed.
    #[error("the agent isn't taking input: {0}")]
    Io(#[from] std::io::Error),
    /// The connection is closed: the agent's output ended, or the client was closed.
    #[error("the agent's connection is closed")]
    Closed,
    /// The agent's process ended, with this status.
    #[error("the agent ended ({0})")]
    Exited(ExitStatus),
    /// The agent answered with an error.
    #[error("{message} (code {code})")]
    Rpc {
        /// Its code ([`AUTH_REQUIRED`], [`METHOD_NOT_FOUND`], …).
        code: i64,
        /// Its message.
        message: String,
        /// What else it sent with it, if anything.
        data: Option<Value>,
    },
    /// The agent didn't answer in time.
    #[error("the agent didn't answer {method} within {after:?}")]
    Timeout {
        /// The request it didn't answer.
        method: String,
        /// How long the client waited.
        after: Duration,
    },
    /// The agent's answer doesn't follow the protocol.
    #[error("the agent broke the protocol: {0}")]
    Protocol(String),
    /// The agent speaks a version of the protocol this client doesn't.
    #[error(
        "the agent speaks ACP version {answered}; this client speaks versions {} to {}",
        crate::OLDEST_VERSION,
        crate::LATEST_VERSION
    )]
    UnsupportedVersion {
        /// The version the agent answered with.
        answered: u64,
    },
    /// The agent didn't say it offers this method (`session/load` without `loadSession`).
    #[error("the agent doesn't offer {0}")]
    NotOffered(&'static str),
}

impl Error {
    /// Whether the agent wants the client to sign in first (ACP's `auth_required`).
    #[must_use]
    pub const fn is_auth_required(&self) -> bool {
        matches!(self, Self::Rpc { code, .. } if *code == AUTH_REQUIRED)
    }

    /// Whether the agent doesn't have the method that was called.
    #[must_use]
    pub const fn is_method_not_found(&self) -> bool {
        matches!(self, Self::Rpc { code, .. } if *code == METHOD_NOT_FOUND)
    }

    /// Whether the connection has ended (closed, or the agent's process exited).
    #[must_use]
    pub const fn is_ended(&self) -> bool {
        matches!(self, Self::Closed | Self::Exited(_))
    }

    /// The agent's own words for an error it answered with.
    #[must_use]
    pub fn rpc_message(&self) -> Option<&str> {
        match self {
            Self::Rpc { message, .. } => Some(message),
            _ => None,
        }
    }
}

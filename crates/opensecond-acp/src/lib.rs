//! One client for the Agent Client Protocol (ACP): an agent process (`agy acp`, or any agent
//! in the ACP registry) spoken to over its standard input and output, in JSON-RPC 2.0, one
//! message per line.
//!
//! - **Connecting.** [`Client::spawn`] starts the agent's process with the caller's command,
//!   arguments, folder and environment; [`Client::over`] speaks over any pair of pipes (a
//!   stand-in agent in tests). Either gives the client and its [`Events`].
//! - **Starting.** [`Client::initialize`] offers version 2 of the protocol and takes the agent's
//!   answer when it is 1 or 2, reading its capabilities (`loadSession`, its prompts, its
//!   sign-in methods, `sessionCapabilities.resume`) in either version's shape. Then
//!   [`Client::authenticate`], and a session: [`Client::new_session`],
//!   [`Client::load_session`] (which collects what the agent replays) or
//!   [`Client::resume_session`]; [`Client::set_model`] and [`Client::set_mode`].
//! - **Turns.** [`Client::prompt`] (or [`Client::send_prompt`], to send now and wait later)
//!   gives back why the turn ended; what the agent streams meanwhile comes as
//!   [`Event::Update`]s, in order, before the answer. [`Client::cancel`] stops a turn.
//! - **The agent's requests.** A `session/request_permission` (or any request this client
//!   doesn't know) comes as an [`Event::Request`] for the caller to answer ([`permission`] has
//!   the answers). The client says it lends no files and no terminal, and refuses requests for
//!   them (`fs/…`, `terminal/…`) itself, with "method not found".
//! - **Ending.** [`Client::close`] closes the agent's input, gives it a moment, then kills it;
//!   [`Client::kill`] kills it now, and so does dropping the client. When the agent's output
//!   ends, every request still waiting fails with [`Error::Exited`] (its status) or
//!   [`Error::Closed`], and the events end.
//!
//! A line that isn't JSON, or is longer than the options allow, is skipped with a warning; an
//! answer to no waiting request is ignored.

mod client;
mod error;
pub mod permission;
mod types;

#[cfg(test)]
mod tests;

pub use client::{
    Client, Event, Events, IncomingRequest, Options, PendingPrompt, Reply, Spawn, Stderr,
};
pub use error::{AUTH_REQUIRED, Error, INTERNAL_ERROR, INVALID_PARAMS, METHOD_NOT_FOUND};
pub use types::{
    AuthMethod, Implementation, Initialized, LATEST_VERSION, LoadedSession, McpCapabilities,
    OLDEST_VERSION, PromptAnswer, PromptCapabilities, ProtocolVersion, SessionAnswer,
    SessionParams, StopReason, text_block,
};

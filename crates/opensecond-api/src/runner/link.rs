//! A runner's own connection to its server (`GET /api/runner/connect`), for a runner the server
//! can't call: one behind NAT, or one that has no address of its own.
//!
//! The runner opens a WebSocket to the server with its token (`Authorization: Bearer
//! <token>`) and keeps it open. The server then sends over it the very requests it would make
//! of the runner's HTTP API, and the runner answers each one as its API would, so every route,
//! the token check included, behaves as it does over HTTP. Many requests run at once; each has
//! an `id` of the server's, unique on that connection.
//!
//! The frames:
//!
//! | from | message | what |
//! |------|---------|------|
//! | server | text [`ToRunner::Request`] | a request: method, path, query, headers, and a body that is either in it (`body`) or follows (`streamed`) |
//! | server | binary [`Chunk`] | the next part of a streamed request's body (an upload) |
//! | server | text [`ToRunner::End`] | a streamed request's body is all sent |
//! | server | text [`ToRunner::Cancel`] | the server no longer wants the answer (the app closed a live stream): the runner drops the request |
//! | runner | text [`FromRunner::Head`] | the answer's status and headers, first |
//! | runner | binary [`Chunk`] | the next part of the answer's body |
//! | runner | text [`FromRunner::End`] | the answer is complete, or (with `error`) broke off |
//!
//! A body's parts go as binary messages, each a [`CHUNK_HEADER`]-byte header (a kind byte,
//! [`CHUNK_BODY`], then the request's id as 8 bytes, big-endian) and the bytes; a part is at
//! most [`CHUNK_MAX`] bytes. Binary rather than base64 in text: a file of 200 MB stays 200 MB
//! on the way, and neither side encodes it. A message of a kind a side doesn't know is
//! skipped, and so is a part or an end for an id it doesn't know (a request it already
//! dropped).
//!
//! A runner keeps one connection: a new one from the same runner replaces the old, whose
//! requests then fail as unanswered. The runner sends a WebSocket ping every
//! [`PING_EVERY_SECS`] seconds; either side counts a connection silent for
//! [`SILENT_SECS`] seconds as gone.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// The server's route a runner opens its connection on.
pub const CONNECT_PATH: &str = "/api/runner/connect";

/// A paired runner's `url` when it has no address of its own and only dials out (`POST
/// /api/runner/pair`); an empty `url` says the same.
pub const CONNECT_ONLY: &str = "connect";

/// The bytes before a body part's own: its kind and its request's id.
pub const CHUNK_HEADER: usize = 9;

/// A body part's kind byte: the bytes are the next part of the body.
pub const CHUNK_BODY: u8 = b'b';

/// The most bytes of a body one binary message carries.
pub const CHUNK_MAX: usize = 64 * 1024;

/// How often the runner pings its connection, in seconds.
pub const PING_EVERY_SECS: u64 = 20;

/// How long a connection may be silent (not even a ping or its answer) before either side
/// counts it as gone, in seconds.
pub const SILENT_SECS: u64 = 60;

/// A text message from the server to the runner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
#[non_exhaustive]
pub enum ToRunner {
    /// A request for the runner's API.
    Request(LinkRequest),
    /// The streamed request `id`'s body is all sent.
    End {
        /// The request.
        id: u64,
    },
    /// The server no longer wants request `id`'s answer.
    Cancel {
        /// The request.
        id: u64,
    },
}

/// A request for the runner's API, as the server would send it over HTTP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkRequest {
    /// Its id, unique on this connection; the answer's frames carry it.
    pub id: u64,
    /// `GET`, `POST` or `PUT`.
    pub method: String,
    /// The path, starting with `/`.
    pub path: String,
    /// The query, without its `?` (empty: none).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub query: String,
    /// The headers, by lowercase name (`authorization`, `content-type`, `content-length`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    /// The body, when it is text and sent whole (a JSON call's).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    /// Whether the body follows in binary parts, then an [`ToRunner::End`] (an upload).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub streamed: bool,
}

/// A text message from the runner to the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
#[non_exhaustive]
pub enum FromRunner {
    /// Request `id`'s answer begins: its status and headers. Its body's parts follow.
    Head {
        /// The request.
        id: u64,
        /// The HTTP status.
        status: u16,
        /// The headers, by lowercase name.
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        headers: BTreeMap<String, String>,
    },
    /// Request `id`'s answer is complete or, with `error`, broke off.
    End {
        /// The request.
        id: u64,
        /// Why the body broke off, in words (none: it is complete).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

/// A body part as a binary message: its header, then its bytes.
///
/// ```
/// use opensecond_api::runner::link::Chunk;
///
/// let message = Chunk::body(7, b"hello");
/// let chunk = Chunk::parse(&message).unwrap();
/// assert_eq!((chunk.id, chunk.bytes), (7, &b"hello"[..]));
/// assert!(Chunk::parse(&message[..4]).is_none());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Chunk<'a> {
    /// Its kind ([`CHUNK_BODY`]).
    pub kind: u8,
    /// Its request's id.
    pub id: u64,
    /// The body's bytes it carries.
    pub bytes: &'a [u8],
}

impl<'a> Chunk<'a> {
    /// A binary message carrying `bytes` of request `id`'s body.
    #[must_use]
    pub fn body(id: u64, bytes: &[u8]) -> Vec<u8> {
        let mut message = Vec::with_capacity(CHUNK_HEADER + bytes.len());
        message.push(CHUNK_BODY);
        message.extend_from_slice(&id.to_be_bytes());
        message.extend_from_slice(bytes);
        message
    }

    /// The part a binary message carries; `None` when it is shorter than a header.
    #[must_use]
    pub fn parse(message: &'a [u8]) -> Option<Self> {
        let (&kind, rest) = message.split_first()?;
        let (id, bytes) = rest.split_first_chunk::<8>()?;
        Some(Self {
            kind,
            id: u64::from_be_bytes(*id),
            bytes,
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_frames_spell_their_type_and_leave_out_what_they_do_not_carry() {
        let request = ToRunner::Request(LinkRequest {
            id: 3,
            method: "GET".to_owned(),
            path: "/accounts".to_owned(),
            query: String::new(),
            headers: BTreeMap::new(),
            body: None,
            streamed: false,
        });
        assert_eq!(
            serde_json::to_value(&request).unwrap(),
            json!({ "type": "request", "id": 3, "method": "GET", "path": "/accounts" })
        );
        let end: FromRunner = serde_json::from_value(json!({ "type": "end", "id": 3 })).unwrap();
        assert_eq!(end, FromRunner::End { id: 3, error: None });
        assert_eq!(
            serde_json::to_value(ToRunner::Cancel { id: 4 }).unwrap(),
            json!({ "type": "cancel", "id": 4 })
        );
    }

    #[test]
    fn a_chunk_is_its_kind_its_id_and_its_bytes() {
        let message = Chunk::body(0x0102, b"ab");
        assert_eq!(message, [b'b', 0, 0, 0, 0, 0, 0, 1, 2, b'a', b'b']);
        let empty = Chunk::body(9, b"");
        assert_eq!(Chunk::parse(&empty).unwrap().bytes, b"");
        assert_eq!(empty.len(), CHUNK_HEADER);
    }
}

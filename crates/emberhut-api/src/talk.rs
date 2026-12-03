//! `POST /api/talk`: say something in a room. The server answers at once; the reply shows up in
//! the chat (and on the live stream while it is written).

use serde::{Deserialize, Serialize};

use crate::chat::ChatFile;
use crate::ids::{MessageId, RoomId};
use crate::time::Timestamp;

/// What sending a message does while a room is already busy.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub enum BusySendMode {
    /// Wait in FIFO order behind the running turn (default).
    #[default]
    Queue,
    /// Cleanly interrupt the running turn and start the new message immediately.
    Interrupt,
}

/// A user message queued behind a room's active turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct QueuedMessage {
    /// The message's id.
    pub id: MessageId,
    /// Short preview snippet shown in the queued messages tray.
    pub text: String,
    /// When the message was queued.
    pub at: Timestamp,
}

/// Maximum character length of a quoted reply excerpt.
pub const REPLY_QUOTE_MAX: usize = 1_000;

/// Maximum number of quoted messages or excerpts attached to a single reply.
pub const MAX_REPLY_QUOTES: usize = 8;

/// A single message or excerpt quoted by a reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct QuoteInput {
    /// The quoted message's id.
    #[cfg_attr(feature = "validate", garde(dive))]
    pub message_id: MessageId,
    /// Optional exact excerpt selected from the quoted message (trimmed; at most 1 000 characters).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(length(chars, max = REPLY_QUOTE_MAX)))]
    pub excerpt: Option<String>,
}

impl QuoteInput {
    /// Quotes a whole message by id.
    #[must_use]
    pub const fn message(message_id: MessageId) -> Self {
        Self {
            message_id,
            excerpt: None,
        }
    }

    /// Quotes an exact excerpt from `message_id` (trims whitespace; blank excerpts become `None`).
    #[must_use]
    pub fn excerpt(message_id: MessageId, excerpt: impl Into<String>) -> Self {
        let trimmed = excerpt.into().trim().to_owned();
        Self {
            message_id,
            excerpt: (!trimmed.is_empty()).then_some(trimmed),
        }
    }
}

/// What the person says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct TalkRequest {
    /// The text. Not blank unless files come with it; at most 100 000 UTF-16 units.
    #[cfg_attr(feature = "validate", garde(custom(crate::rules::text_or_files(&self.files)), length(utf16, max = 100_000)))]
    pub text: String,
    /// Files stored with `POST /api/uploads`, sent back whole. The server drops any whose path
    /// isn't in its uploads folder.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub files: Vec<ChatFile>,
    /// The message this one replies to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub reply_to: Option<MessageId>,
    /// Exact excerpt quoted from the replied-to message (trimmed; at most 1 000 characters).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(length(chars, max = REPLY_QUOTE_MAX)))]
    pub reply_quote: Option<String>,
    /// Quoted messages and excerpts attached to this reply (at most 8, in order).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "validate", garde(length(max = MAX_REPLY_QUOTES), dive))]
    pub quotes: Vec<QuoteInput>,
    /// The room; Main when left out.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub room: RoomId,
    /// Optional per-message override for how sending in a busy room behaves.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub mode: Option<BusySendMode>,
}

impl TalkRequest {
    /// Plain text in a room, with no files and not a reply.
    #[must_use]
    pub fn text(room: RoomId, text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            files: Vec::new(),
            reply_to: None,
            reply_quote: None,
            quotes: Vec::new(),
            room,
            mode: None,
        }
    }

    /// Override the configured busy send mode for this message.
    #[must_use]
    pub const fn with_mode(mut self, mode: BusySendMode) -> Self {
        self.mode = Some(mode);
        self
    }

    /// The same message with these files (stored with `POST /api/uploads`) attached.
    #[must_use]
    pub fn with_files(mut self, files: Vec<ChatFile>) -> Self {
        self.files = files;
        self
    }

    /// The same message as a reply to `message`.
    #[must_use]
    pub fn with_reply_to(mut self, message: MessageId) -> Self {
        self.reply_to = Some(message);
        self
    }

    /// The same message quoting a specific excerpt from the replied-to message.
    #[must_use]
    pub fn with_reply_quote(mut self, quote: impl Into<String>) -> Self {
        let trimmed = quote.into().trim().to_owned();
        self.reply_quote = (!trimmed.is_empty()).then_some(trimmed);
        self
    }

    /// The same message with an ordered list of quoted messages/excerpts attached.
    #[must_use]
    pub fn with_quotes(mut self, quotes: Vec<QuoteInput>) -> Self {
        self.quotes = quotes;
        self
    }
}

/// `POST /api/talk`'s answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TalkReply {
    /// Always `true`: a failure is an `ErrorBody` with status 500.
    pub ok: bool,
    /// A turn started (or was queued behind the one running): the reply comes with the next
    /// polls.
    #[serde(default)]
    pub started: bool,
    /// The message's id, when the server gives it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<MessageId>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_send_mode_and_request_wire() {
        let req = TalkRequest::text(RoomId::new(2), "hi").with_mode(BusySendMode::Interrupt);
        let wire = serde_json::to_value(&req).unwrap();
        assert_eq!(wire["mode"], "interrupt");
        assert_eq!(serde_json::from_value::<TalkRequest>(wire).unwrap(), req);

        let plain = TalkRequest::text(RoomId::new(2), "hi");
        assert!(serde_json::to_value(&plain).unwrap().get("mode").is_none());
        assert_eq!(BusySendMode::default(), BusySendMode::Queue);
    }
}

//! What one observed turn says about the world, handed from a perceiving plugin to a
//! grounding one without either crate depending on the other: the mentions the turn makes
//! (with any stable keys such as a sender id, a link or a pull request) and the claims it
//! asserts or retracts about them.
//!
//! A [`GroundingSource`] is wired in by the host; the consumer waits for the packet of a
//! given message, bounded by a timeout, so it never blocks on a turn that will not come.

use std::fmt;
use std::time::Duration;

use futures_util::future::BoxFuture;
use jiff::Timestamp;
use opensecond_core::{MessageId, RoomId};

/// Who wrote the message a packet is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Speaker {
    /// The hut's owner.
    Person,
    /// The assistant itself.
    Assistant,
    /// Anyone or anything else (a contact, a program).
    Other,
}

impl Speaker {
    /// The speaker for a canonical message author label (`"owner"`, `"assistant"`, ...).
    #[must_use]
    pub fn from_author(author: &str) -> Self {
        match author.trim() {
            "owner" => Self::Person,
            "assistant" => Self::Assistant,
            _ => Self::Other,
        }
    }

    /// Its word: `person`, `assistant` or `other`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Assistant => "assistant",
            Self::Other => "other",
        }
    }
}

/// A stable key naming what a mention refers to (a sender id, a link, a pull request).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GroundingKey {
    /// Key namespace (`sender_id`, `url`, `pr`, ...).
    pub kind: String,
    /// Key value within the namespace.
    pub value: String,
    /// Whether one thing can hold only one value of this kind.
    pub exclusive: bool,
}

/// One thing the turn mentions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GroundingMention {
    /// Mention identifier, unique within the packet.
    pub id: String,
    /// The words used for it.
    pub surface: String,
    /// Stable keys it carries.
    pub keys: Vec<GroundingKey>,
}

/// Whether a claim states or withdraws a value.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GroundingPolarity {
    /// The value holds.
    Assert,
    /// The value no longer holds.
    Retract,
}

/// One claim the turn makes about a mention.
#[derive(Clone, Debug, PartialEq)]
pub struct GroundingClaim {
    /// Claim identifier, unique within the packet.
    pub id: String,
    /// The mention it is about.
    pub subject_mention_id: String,
    /// The predicate as said (`ships on`, `moved to`, ...).
    pub predicate: String,
    /// The value as said.
    pub value: String,
    /// Assert or retract.
    pub polarity: GroundingPolarity,
    /// A time phrase as said (`tomorrow`, `until Friday`), when there is one.
    pub when: Option<String>,
    /// Calibrated confidence in `[0, 1]`.
    pub confidence: f64,
    /// The words the claim was read from.
    pub evidence: String,
}

/// What one observed message says about the world.
#[derive(Clone, Debug, PartialEq)]
pub struct GroundingPacket {
    /// Room the message was posted in.
    pub room: RoomId,
    /// The message.
    pub message_id: MessageId,
    /// Who wrote it.
    pub speaker: Speaker,
    /// When it was observed.
    pub observed_at: Timestamp,
    /// Things it mentions.
    pub mentions: Vec<GroundingMention>,
    /// Claims it makes about them (only ones the perceiver accepted).
    pub claims: Vec<GroundingClaim>,
}

/// Where a grounding plugin reads each observed turn's [`GroundingPacket`], wired by the host.
pub trait GroundingSource: Send + Sync + fmt::Debug {
    /// Whether packets will follow observed turns at all (a perceiver is on and ready).
    fn is_ready(&self) -> bool;

    /// How long to wait for one turn's packet before giving up on it.
    fn wait_budget(&self) -> Duration;

    /// Waits up to `timeout` for the packet about `message_id`, taking it off the feed; none
    /// when the turn was not perceived (or yielded nothing to ground) in time.
    fn wait_for(
        &self,
        message_id: MessageId,
        timeout: Duration,
    ) -> BoxFuture<'_, Option<GroundingPacket>>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authors_map_to_speakers() {
        assert_eq!(Speaker::from_author("owner"), Speaker::Person);
        assert_eq!(Speaker::from_author("assistant"), Speaker::Assistant);
        assert_eq!(Speaker::from_author("Hussein"), Speaker::Other);
        assert_eq!(Speaker::Other.as_str(), "other");
    }
}

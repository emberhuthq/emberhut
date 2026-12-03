//! Replying to one message: its quote waits above the composer until the next message is sent
//! (which carries it as `replyTo`), the user drops it, or another room opens (a reply is to a
//! message of the room left: [`Store::switch_draft`] drops it).

use emberhut_api::chat::{ChatMessage, FileKind, Quote};
use emberhut_api::ids::MessageId;
use emberhut_api::talk::REPLY_QUOTE_MAX;
use gpui_kit::Context;

use super::Store;

/// How much of a message its quote keeps, in characters (the server's quotes are as long).
const QUOTED: usize = 160;

/// Normalizes a selected excerpt for quoting: trims outer whitespace, drops blanks, and bounds
/// it to [`REPLY_QUOTE_MAX`] characters.
#[must_use]
pub(crate) fn normalize_quote_excerpt(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(REPLY_QUOTE_MAX).collect())
}

/// The quote a reply to `message` carries when the user highlighted `excerpt` in it: who said
/// it and when, that exact normalized excerpt, and its first picture or video. Returns `None`
/// for event lines or blank selections.
#[must_use]
pub(crate) fn quote_excerpt_of(message: &ChatMessage, excerpt: &str) -> Option<Quote> {
    if message.event {
        return None;
    }
    let text = normalize_quote_excerpt(excerpt)?;
    Some(Quote {
        id: message.id,
        mine: message.mine,
        at: Some(message.at.clone()),
        text,
        file: message
            .files
            .iter()
            .find(|file| matches!(file.kind, FileKind::Image | FileKind::Video))
            .cloned(),
        quoted: true,
    })
}

/// The quote a reply to `message` carries: who said it and when, its first words, and its
/// first picture or video.
#[must_use]
pub(crate) fn quote_of(message: &ChatMessage) -> Quote {
    Quote {
        id: message.id,
        mine: message.mine,
        at: Some(message.at.clone()),
        text: message.text.trim().chars().take(QUOTED).collect(),
        file: message
            .files
            .iter()
            .find(|file| matches!(file.kind, FileKind::Image | FileKind::Video))
            .cloned(),
        quoted: false,
    }
}

impl Store {
    /// The quote waiting above the composer.
    #[must_use]
    pub(crate) fn replying(&self) -> Option<&Quote> {
        self.replying.as_ref()
    }

    /// Reply: `message` (of the open room) is quoted above the composer.
    pub(crate) fn reply_to(&mut self, message: &ChatMessage, cx: &mut Context<'_, Self>) {
        self.replying = Some(quote_of(message));
        cx.notify();
    }

    /// Reply quoting an exact `selected_text` excerpt from `message_id` in the open room.
    pub(crate) fn reply_with_quote(
        &mut self,
        message_id: MessageId,
        selected_text: &str,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let Some(quote) = self
            .chats
            .messages(self.room)
            .iter()
            .find(|message| message.id == message_id)
            .and_then(|message| quote_excerpt_of(message, selected_text))
        else {
            return false;
        };
        self.replying = Some(quote);
        cx.notify();
        true
    }

    /// The X on the quote: the next message isn't a reply after all.
    pub(crate) fn stop_replying(&mut self, cx: &mut Context<'_, Self>) {
        self.replying = None;
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::fixtures::message_at;

    #[test]
    fn a_quote_keeps_who_when_the_first_words_and_a_picture() {
        let message = message_at(
            7,
            "2026-11-25T08:00:00Z",
            json!({"mine": true, "text": format!("  {}", "x".repeat(200)),
                "files": [{"name": "a.pdf", "url": "/uploads/a.pdf", "kind": "file"},
                          {"name": "b.png", "url": "/uploads/b.png", "kind": "image"}]}),
        );
        let quote = quote_of(&message);
        assert_eq!(quote.id, message.id);
        assert!(quote.mine);
        assert_eq!(quote.text.chars().count(), QUOTED);
        assert_eq!(quote.file.map(|file| file.name).as_deref(), Some("b.png"));
        assert!(!quote.quoted);
    }

    #[test]
    fn quote_excerpt_normalizes_bounds_and_rejects_events() {
        assert_eq!(normalize_quote_excerpt("  \n\t "), None);
        assert_eq!(
            normalize_quote_excerpt("  exact selected clause  ").as_deref(),
            Some("exact selected clause")
        );
        let over = "é".repeat(REPLY_QUOTE_MAX + 15);
        assert_eq!(
            normalize_quote_excerpt(&over).unwrap().chars().count(),
            REPLY_QUOTE_MAX
        );

        let event = message_at(
            8,
            "2026-11-25T08:00:00Z",
            json!({"event": true, "text": "x"}),
        );
        assert_eq!(quote_excerpt_of(&event, "x"), None);

        let message = message_at(
            9,
            "2026-11-25T08:00:00Z",
            json!({
                "mine": false,
                "text": "Full parent message text",
                "files": [{"name": "pic.png", "url": "/uploads/pic.png", "kind": "image"}]
            }),
        );
        assert_eq!(quote_excerpt_of(&message, "   "), None);
        let excerpt = quote_excerpt_of(&message, "  parent message  ").unwrap();
        assert_eq!(excerpt.id, message.id);
        assert!(!excerpt.mine);
        assert_eq!(excerpt.text, "parent message");
        assert!(excerpt.quoted);
        assert_eq!(excerpt.file.map(|f| f.name).as_deref(), Some("pic.png"));
    }
}

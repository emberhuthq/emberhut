//! Short texts (a card's title, a task's title) laid out the way most of their letters read:
//! mostly Arabic from the right edge, with a direction mark first so a mixed line keeps its
//! order (see [`crate::prose::direction`]). Longer texts that aren't a chat message (a note, a
//! session's answer, a party's turn) start from the right edge when their first letter does.

use gpui_kit::prelude::*;
use gpui_kit::{Div, Styled, div, px};

use crate::prose::direction;

/// `text` in a block of the width it is given, from the right edge when most of its letters are
/// Arabic or Hebrew. Style it like any `div` (its size, weight and colour).
pub(crate) fn reads(text: &str) -> Div {
    div()
        .w_full()
        .when(mostly_right(text), Styled::text_right)
        .child(direction::marked(text))
}

/// Words in a row beside something of fixed width (a badge, an icon): they take the room left
/// and wrap inside it. A bare text child of a flex row is as wide as its whole text and cannot
/// shrink, so a long line would run past its card; `min_w_0` lets it.
pub(crate) fn flowing(text: &str) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .when(starts_right(text), Styled::text_right)
        .child(direction::marked_by_first(text))
}

/// A longer text, one block per paragraph, each read and aligned the way it starts: an English
/// paragraph from the left edge, an Arabic one from the right, whatever the words inside it.
/// Every block wraps inside the width it is given.
pub(crate) fn paragraphs(text: &str) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .w_full()
        .min_w_0()
        .children(
            text.split('\n')
                .map(str::trim_end)
                .filter(|line| !line.trim().is_empty())
                .map(|line| {
                    div()
                        .w_full()
                        .min_w_0()
                        .when(starts_right(line), Styled::text_right)
                        .child(direction::marked_by_first(line))
                }),
        )
}

/// A longer text shown in at most `lines` lines (a preview): one block per paragraph, each
/// read and aligned the way it starts, as [`paragraphs`] lays them out. The first paragraph
/// may take all the lines, each next one a line fewer, and paragraphs past the last line are
/// left for the full text.
pub(crate) fn clamped(text: &str, lines: usize) -> Div {
    div().flex().flex_col().w_full().min_w_0().children(
        text.split('\n')
            .map(str::trim_end)
            .filter(|line| !line.trim().is_empty())
            .take(lines)
            .enumerate()
            .map(|(i, line)| {
                div()
                    .w_full()
                    .min_w_0()
                    .when(starts_right(line), Styled::text_right)
                    .line_clamp(lines - i)
                    .child(direction::marked_by_first(line))
            }),
    )
}

/// Whether a short text (a title, a name, a line) sits at the right edge: most of its letters
/// are Arabic or Hebrew. Draw it [`direction::marked`] too, so it keeps its order.
#[must_use]
pub(crate) fn mostly_right(text: &str) -> bool {
    direction::of_most_letters(text).is_rtl()
}

/// Whether a longer text (a note, an answer, a turn) starts at the right edge: its first letter
/// is Arabic or Hebrew, as a chat message's paragraph does.
#[must_use]
pub(crate) fn starts_right(text: &str) -> bool {
    direction::of_first_letter(text).is_rtl()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_short_text_follows_most_of_its_letters() {
        assert!(mostly_right("مراجعة الإعلانات"));
        assert!(!mostly_right("ليلى reads the morning paper"));
        assert!(!mostly_right("Site launch"));
        assert!(!mostly_right(""));
    }

    #[test]
    fn a_longer_text_follows_its_first_letter() {
        assert!(starts_right("مرحبا, this is mixed"));
        assert!(!starts_right("Hello مرحبا بك في البيت"));
        assert!(starts_right("1. خطوة أولى"));
        assert!(!starts_right("12 34"));
    }
}

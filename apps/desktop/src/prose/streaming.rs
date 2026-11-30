//! Incremental markdown parsing for streaming assistant replies.
//!
//! Sealed completed blocks (delimited by `\n\n` outside open code fences) are parsed once and
//! cached. Only the active trailing block is re-parsed on each reveal tick, with unclosed
//! markdown delimiters (code fences, bold `**`, inline `` ` ``) auto-balanced so streaming
//! prose renders cleanly before closing tokens arrive.

use std::borrow::Cow;
use std::rc::Rc;

use super::blocks;
use super::parsed::{self, Drawn, MOST_BLOCKS, MOST_CELLS, Parsed};

/// Incremental markdown parser that seals completed prefix blocks and auto-balances the active tail.
#[derive(Clone, Debug)]
pub(crate) struct StreamingParsed {
    sealed_bytes: usize,
    sealed_blocks: Vec<Drawn>,
    cells_left: usize,
    last_text: String,
    parsed: Rc<Parsed>,
}

impl Default for StreamingParsed {
    fn default() -> Self {
        Self {
            sealed_bytes: 0,
            sealed_blocks: Vec::new(),
            cells_left: MOST_CELLS,
            last_text: String::new(),
            parsed: Rc::new(Parsed::from_blocks("", Vec::new())),
        }
    }
}

impl StreamingParsed {
    /// Clears cached blocks so the next update parses from the start.
    pub(crate) fn reset(&mut self) {
        self.sealed_bytes = 0;
        self.sealed_blocks.clear();
        self.cells_left = MOST_CELLS;
        self.last_text.clear();
        self.parsed = Rc::new(Parsed::from_blocks("", Vec::new()));
    }

    /// Updates parsed blocks for `text`, sealing newly completed blocks and returning the full view.
    pub(crate) fn update(&mut self, text: &str) -> Rc<Parsed> {
        let trimmed = text.trim();
        if trimmed == self.last_text && !self.last_text.is_empty() {
            return Rc::clone(&self.parsed);
        }
        if trimmed.is_empty() {
            if !self.last_text.is_empty() {
                self.reset();
            }
            return Rc::clone(&self.parsed);
        }
        let prefix_valid = self.sealed_bytes <= trimmed.len()
            && self.sealed_bytes <= self.last_text.len()
            && trimmed.is_char_boundary(self.sealed_bytes)
            && trimmed.as_bytes()[..self.sealed_bytes]
                == self.last_text.as_bytes()[..self.sealed_bytes];
        if !prefix_valid {
            self.sealed_bytes = 0;
            self.sealed_blocks.clear();
            self.cells_left = MOST_CELLS;
        }

        let unsealed = &trimmed[self.sealed_bytes..];
        if let Some(rel_end) = last_safe_boundary(unsealed)
            && rel_end > 0
            && self.sealed_blocks.len() < MOST_BLOCKS
        {
            let newly_sealed = &unsealed[..rel_end];
            for block in blocks::blocks(newly_sealed, true) {
                if self.sealed_blocks.len() >= MOST_BLOCKS {
                    break;
                }
                self.sealed_blocks
                    .push(parsed::drawn(block, &mut self.cells_left));
            }
            self.sealed_bytes += rel_end;
        }

        let tail = trimmed[self.sealed_bytes..].trim_start_matches('\n');
        let mut combined = self.sealed_blocks.clone();
        if !tail.is_empty() && combined.len() < MOST_BLOCKS {
            let balanced = balance_tail(tail);
            let mut cells = self.cells_left;
            for block in blocks::blocks(balanced.as_ref(), true) {
                if combined.len() >= MOST_BLOCKS {
                    break;
                }
                combined.push(parsed::drawn(block, &mut cells));
            }
        }

        self.last_text.clear();
        self.last_text.push_str(trimmed);
        self.parsed = Rc::new(Parsed::from_blocks(trimmed, combined));
        Rc::clone(&self.parsed)
    }

    /// Returns the most recently parsed streaming blocks when non-empty.
    #[must_use]
    pub(crate) fn current(&self) -> Option<&Rc<Parsed>> {
        (!self.last_text.is_empty()).then_some(&self.parsed)
    }

    #[cfg(test)]
    fn sealed_bytes(&self) -> usize {
        self.sealed_bytes
    }
}

/// Finds the byte offset of the end of the last `\n\n` boundary outside any open code fence.
fn last_safe_boundary(slice: &str) -> Option<usize> {
    let mut fence: Option<char> = None;
    let mut last_boundary = None;
    let mut pos = 0;

    for raw_line in slice.split_inclusive('\n') {
        let trimmed = raw_line.trim_end_matches(['\r', '\n']);
        let marker = trimmed.trim_start();
        if let Some(active) = fence {
            if (active == '`' && marker.starts_with("```"))
                || (active == '~' && marker.starts_with("~~~"))
            {
                fence = None;
            }
        } else if marker.starts_with("```") {
            fence = Some('`');
        } else if marker.starts_with("~~~") {
            fence = Some('~');
        } else if marker.is_empty() && raw_line.ends_with('\n') {
            last_boundary = Some(pos + raw_line.len());
        }
        pos += raw_line.len();
    }

    // Do not seal the very last line's blank terminator if there are trailing lines in a list/table:
    // sealing only up to the blank line between completed blocks guarantees block isolation.
    last_boundary
}

/// Closes unclosed fenced code blocks, bold `**`, and trailing inline code `` ` `` so partial
/// markdown renders cleanly while streaming.
#[must_use]
pub(crate) fn balance_tail(tail: &str) -> Cow<'_, str> {
    let mut open_fence: Option<&'static str> = None;
    for raw in tail.lines() {
        let marker = raw.trim_start();
        match open_fence {
            Some("```") if marker.starts_with("```") => open_fence = None,
            Some("~~~") if marker.starts_with("~~~") => open_fence = None,
            None if marker.starts_with("```") => open_fence = Some("```"),
            None if marker.starts_with("~~~") => open_fence = Some("~~~"),
            _ => {}
        }
    }

    if let Some(closing) = open_fence {
        let mut out = String::with_capacity(tail.len() + 5);
        out.push_str(tail);
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out.push_str(closing);
        return Cow::Owned(out);
    }

    // Balance unclosed inline backticks and bold `**` outside closed fenced code blocks.
    let mut in_fence: Option<char> = None;
    let mut in_code = false;
    let mut bold_open = false;
    for raw_line in tail.split_inclusive('\n') {
        let marker = raw_line.trim_end_matches(['\r', '\n']).trim_start();
        if let Some(active) = in_fence {
            if (active == '`' && marker.starts_with("```"))
                || (active == '~' && marker.starts_with("~~~"))
            {
                in_fence = None;
            }
            continue;
        }
        if marker.starts_with("```") {
            in_fence = Some('`');
            continue;
        }
        if marker.starts_with("~~~") {
            in_fence = Some('~');
            continue;
        }

        let bytes = raw_line.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if bytes[i] == b'`' {
                in_code = !in_code;
                i += 1;
                continue;
            }
            if !in_code && i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'*' {
                bold_open = !bold_open;
                i += 2;
                continue;
            }
            i += 1;
        }
    }

    if !in_code && !bold_open {
        return Cow::Borrowed(tail);
    }
    let mut out = String::with_capacity(tail.len() + 3);
    out.push_str(tail);
    if in_code {
        out.push('`');
    }
    if bold_open {
        out.push_str("**");
    }
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_completed_paragraphs_and_keeps_open_fence_in_tail() {
        let mut streaming = StreamingParsed::default();
        let first = streaming.update("First paragraph.\n\nSecond still typing");
        assert_eq!(first.blocks.len(), 2);
        let first_seal = streaming.sealed_bytes();
        assert!(first_seal > 0);

        let second = streaming.update("First paragraph.\n\n```rust\nfn main() {");
        assert!(second.blocks.len() >= 2);
        // Does not advance sealed bytes inside an unclosed code fence.
        assert_eq!(streaming.sealed_bytes(), first_seal);
    }

    #[test]
    fn resets_when_streamed_text_diverges_or_shrinks() {
        let mut streaming = StreamingParsed::default();
        let _ = streaming.update("Alpha paragraph.\n\nBeta");
        assert!(streaming.sealed_bytes() > 0);
        let reset = streaming.update("Different start");
        assert_eq!(streaming.sealed_bytes(), 0);
        assert_eq!(reset.blocks.len(), 1);
    }

    #[test]
    fn balances_unclosed_fence_bold_and_backtick() {
        assert_eq!(
            balance_tail("```ts\nconst x = 1;").as_ref(),
            "```ts\nconst x = 1;\n```"
        );
        assert_eq!(balance_tail("Here is **bold").as_ref(), "Here is **bold**");
        assert_eq!(balance_tail("Call `foo").as_ref(), "Call `foo`");
        assert_eq!(
            balance_tail("Complete **bold**.").as_ref(),
            "Complete **bold**."
        );
        assert_eq!(
            balance_tail("```sh\necho `ok\n```\nAfter **closed** fence").as_ref(),
            "```sh\necho `ok\n```\nAfter **closed** fence"
        );
    }
}

//! Per-room conversation context window usage rules and fallback model window sizes.

use jiff::Timestamp;

use crate::RoomId;

/// Default fallback context window (tokens) when neither runtime nor model table specifies one.
pub const DEFAULT_CONTEXT_WINDOW: u64 = 200_000;

/// Latest known conversation context window usage for a room.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoomContextSnapshot {
    /// The room this snapshot belongs to.
    pub room: RoomId,
    /// Occupied conversation context tokens for the latest turn or step.
    pub used_tokens: u64,
    /// Effective model context window size in tokens.
    pub max_tokens: u64,
    /// Rounded percentage of the context window occupied (`0..=100`).
    pub percent: u8,
    /// Non-cached input tokens from the latest step, when reported by the engine.
    pub input_tokens: Option<u64>,
    /// Cache-read input tokens from the latest step, when reported by the engine.
    pub cache_read_tokens: Option<u64>,
    /// Cache-creation/write input tokens from the latest step, when reported by the engine.
    pub cache_write_tokens: Option<u64>,
    /// Model identifier associated with the latest context reading, when known.
    pub model: Option<String>,
    /// `true` when `max_tokens` or token counts relied on a fallback estimate rather than an
    /// explicit engine-reported window/count.
    pub estimated: bool,
    /// Timestamp when the session was last compacted, if compaction occurred in this session.
    pub compacted_at: Option<Timestamp>,
    /// Timestamp when this context snapshot was last updated.
    pub updated_at: Timestamp,
}

/// What one finished turn cost in tokens, summed over every model call in it.
///
/// One row of `room_turn_usage`: the before-and-after record for context compaction (tokens
/// per turn, cache hit rate).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnUsage {
    /// The room the turn ran in.
    pub room: RoomId,
    /// The agent session the turn ran in, when known.
    pub session_id: Option<String>,
    /// When the turn ended.
    pub at: Timestamp,
    /// Input tokens read at the full price (not from the cache, not written to it).
    pub input_tokens: u64,
    /// Input tokens read from the prompt cache.
    pub cache_read_tokens: u64,
    /// Input tokens written to the prompt cache (any lifetime).
    pub cache_write_tokens: u64,
    /// The part of `cache_write_tokens` written with the one-hour lifetime.
    pub cache_write_1h_tokens: u64,
    /// Output tokens.
    pub output_tokens: u64,
    /// Model calls in the turn (the CLI's `num_turns`).
    pub api_calls: u32,
    /// Context occupied after the turn's last model call.
    pub context_tokens: u64,
    /// The model, when known.
    pub model: Option<String>,
    /// The agent compacted its own transcript during the turn.
    pub compacted: bool,
    /// The turn started a new session instead of resuming one.
    pub fresh_session: bool,
    /// Estimated tokens of each tool result the session itself read (not a helper agent's).
    pub tool_outputs: Vec<u32>,
}

impl TurnUsage {
    /// Every input token the turn sent: full price, cache reads and cache writes.
    #[must_use]
    pub const fn prompt_tokens(&self) -> u64 {
        self.input_tokens
            .saturating_add(self.cache_read_tokens)
            .saturating_add(self.cache_write_tokens)
    }

    /// The share of input tokens served from the cache, or `None` for a turn that sent none.
    #[must_use]
    #[expect(
        clippy::cast_precision_loss,
        reason = "token counts stay far below 2^52; a ratio needs no more precision"
    )]
    pub fn cache_hit_rate(&self) -> Option<f64> {
        let total = self.prompt_tokens();
        (total > 0).then(|| self.cache_read_tokens as f64 / total as f64)
    }

    /// Sum of [`Self::tool_outputs`].
    #[must_use]
    pub fn tool_output_tokens(&self) -> u64 {
        self.tool_outputs.iter().map(|&t| u64::from(t)).sum()
    }
}

/// Computes the rounded percentage (`0..=100`) of `max_tokens` occupied by `used_tokens`.
#[must_use]
pub fn percent_of(used_tokens: u64, max_tokens: u64) -> u8 {
    if max_tokens == 0 {
        return 0;
    }
    let used = u128::from(used_tokens);
    let max = u128::from(max_tokens);
    let rounded = (used.saturating_mul(100).saturating_add(max / 2)) / max;
    u8::try_from(rounded.min(100)).unwrap_or(100)
}

/// Resolves a safe fallback context window (in tokens) when the runtime does not explicitly report
/// `modelUsage.*.contextWindow` or ACP `usage_update.size`.
#[must_use]
pub fn fallback_context_window(model: Option<&str>) -> u64 {
    let Some(raw) = model.map(str::trim).filter(|m| !m.is_empty()) else {
        return DEFAULT_CONTEXT_WINDOW;
    };
    let lower = raw.to_ascii_lowercase();
    if let Some(window) = bracket_window(&lower) {
        return window;
    }
    let base = lower.split('[').next().unwrap_or(&lower).trim();
    if base.contains("gemini-1.5-pro") {
        return 2_000_000;
    }
    if base.contains("gemini") {
        return 1_000_000;
    }
    if base.contains("claude")
        || base.contains("opus")
        || base.contains("sonnet")
        || base.contains("haiku")
    {
        return 200_000;
    }
    if base.contains("gpt-4.1") {
        return 1_000_000;
    }
    if base.contains("gpt-5") {
        return 400_000;
    }
    if is_reasoning_o_model(base) {
        return 200_000;
    }
    if base.contains("gpt-4o") || base.contains("gpt-4-turbo") {
        return 128_000;
    }
    DEFAULT_CONTEXT_WINDOW
}

fn bracket_window(lower: &str) -> Option<u64> {
    let start = lower.find('[')?;
    let rest = &lower[start + 1..];
    let end = rest.find(']')?;
    let tag = rest[..end].trim();
    if let Some(num) = tag.strip_suffix('m') {
        let count = num.trim().parse::<u64>().ok().filter(|&n| n > 0)?;
        return count.checked_mul(1_000_000);
    }
    if let Some(num) = tag.strip_suffix('k') {
        let count = num.trim().parse::<u64>().ok().filter(|&n| n > 0)?;
        return count.checked_mul(1_000);
    }
    None
}

fn is_reasoning_o_model(base: &str) -> bool {
    // Match `o1`, `o3`, `o4` at the start or after a separator such as `/`, `-`, or `:`.
    base.split(['/', ':', ' ']).any(|part| {
        ["o1", "o3", "o4"].iter().any(|prefix| {
            part == *prefix
                || part
                    .strip_prefix(prefix)
                    .is_some_and(|tail| tail.starts_with('-'))
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_of_rounds_clamps_and_handles_zero() {
        assert_eq!(percent_of(0, 0), 0);
        assert_eq!(percent_of(50_000, 0), 0);
        assert_eq!(percent_of(0, 200_000), 0);
        assert_eq!(percent_of(1, 200_000), 0);
        assert_eq!(percent_of(1_000, 200_000), 1);
        assert_eq!(percent_of(999, 200_000), 0);
        assert_eq!(percent_of(45_143, 200_000), 23);
        assert_eq!(percent_of(199_500, 200_000), 100);
        assert_eq!(percent_of(250_000, 200_000), 100);
        assert_eq!(percent_of(u64::MAX, u64::MAX), 100);
        assert_eq!(percent_of(u64::MAX / 2, u64::MAX), 50);
    }

    #[test]
    fn fallback_context_window_covers_known_models_and_suffixes() {
        assert_eq!(fallback_context_window(None), 200_000);
        assert_eq!(fallback_context_window(Some("   ")), 200_000);
        assert_eq!(fallback_context_window(Some("claude-opus-5-5")), 200_000);
        assert_eq!(
            fallback_context_window(Some("claude-opus-5-5[1m]")),
            1_000_000
        );
        assert_eq!(
            fallback_context_window(Some("claude-sonnet-4-6[256k]")),
            256_000
        );
        assert_eq!(fallback_context_window(Some("haiku")), 200_000);
        assert_eq!(
            fallback_context_window(Some("gemini-pro-orchestrator-neon")),
            1_000_000
        );
        assert_eq!(fallback_context_window(Some("gemini-4-neon")), 1_000_000);
        assert_eq!(fallback_context_window(Some("gemini-1.5-pro")), 2_000_000);
        assert_eq!(fallback_context_window(Some("gpt-4.1")), 1_000_000);
        assert_eq!(fallback_context_window(Some("gpt-5")), 400_000);
        assert_eq!(fallback_context_window(Some("o3-mini")), 200_000);
        assert_eq!(fallback_context_window(Some("openai/o4-mini")), 200_000);
        assert_eq!(fallback_context_window(Some("gpt-4o")), 128_000);
        assert_eq!(fallback_context_window(Some("gpt-4-turbo")), 128_000);
        assert_eq!(fallback_context_window(Some("custom-local-model")), 200_000);
        // Word boundaries prevent false o1/o3/o4 matches inside unrelated words.
        assert_eq!(fallback_context_window(Some("foo1-model")), 200_000);
        assert_eq!(fallback_context_window(Some("halo4-small")), 200_000);
    }
}

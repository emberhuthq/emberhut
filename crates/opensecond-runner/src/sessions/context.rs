//! Per-session conversation context window tracking for the runner daemon.

use std::collections::BTreeMap;

use serde_json::{Map, Value, json};

const DEFAULT_CONTEXT_WINDOW: u64 = 200_000;

/// Tracks the latest occupied context window size and breakdown across turns in one session.
#[derive(Debug, Default)]
pub(super) struct ContextTracker {
    snapshot: Option<Value>,
    cached_window: Option<(Option<String>, u64)>,
    model: Option<String>,
    updated_in_turn: bool,
    compacted_at: Option<String>,
}

impl ContextTracker {
    pub(super) fn begin_turn(&mut self) {
        self.updated_in_turn = false;
    }

    pub(super) fn clear(&mut self) {
        self.snapshot = None;
        self.cached_window = None;
        self.updated_in_turn = false;
        self.compacted_at = None;
    }

    pub(super) fn note_init(&mut self, model: Option<String>) {
        if let Some(m) = clean_model(model) {
            self.model = Some(m);
        }
    }

    #[must_use]
    pub(super) fn snapshot(&self) -> Option<Value> {
        self.snapshot.clone()
    }

    #[must_use]
    pub(super) fn used_tokens(&self) -> u64 {
        self.snapshot
            .as_ref()
            .and_then(|s| s.get("usedTokens"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
    }

    /// Records an explicit context snapshot emitted by the ACP translator (`system/context_usage`).
    pub(super) fn on_context_usage(&mut self, msg: &Value, at: &str) -> Option<Value> {
        let used = msg.get("used").and_then(Value::as_u64)?;
        if let Some(m) = clean_model(msg.get("model").and_then(Value::as_str).map(str::to_owned)) {
            self.model = Some(m);
        }
        let explicit_size = msg.get("size").and_then(Value::as_u64).filter(|&s| s > 0);
        if let Some(size) = explicit_size {
            self.cached_window = Some((self.model.clone(), size));
        }
        let (max_tokens, estimated) = match explicit_size {
            Some(size) => (size, false),
            None => (fallback_context_window(self.model.as_deref()), true),
        };
        self.updated_in_turn = true;
        Some(self.store(
            used,
            max_tokens,
            None,
            None,
            None,
            self.model.clone(),
            estimated,
            at,
        ))
    }

    /// Updates context occupancy on `system/compact_boundary`.
    pub(super) fn on_compacted(&mut self, msg: &Value, at: &str) -> Value {
        let meta = msg
            .get("compactMetadata")
            .or_else(|| msg.get("compact_metadata"));
        let post_tokens = meta.and_then(|m| {
            m.get("postTokens")
                .or_else(|| m.get("post_tokens"))
                .and_then(Value::as_u64)
        });
        let existing_max = self
            .snapshot
            .as_ref()
            .and_then(|s| s.get("maxTokens"))
            .and_then(Value::as_u64)
            .filter(|&v| v > 0);
        let existing_est = self
            .snapshot
            .as_ref()
            .and_then(|s| s.get("estimated"))
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let model = self.model.clone();
        let (max_tokens, win_est) = if let Some((_, w)) = &self.cached_window {
            (*w, false)
        } else if let Some(max) = existing_max {
            (max, existing_est)
        } else {
            (fallback_context_window(model.as_deref()), true)
        };
        self.compacted_at = Some(at.to_owned());
        self.updated_in_turn = true;
        self.store(
            post_tokens.unwrap_or(0),
            max_tokens,
            None,
            None,
            None,
            model,
            win_est || post_tokens.is_none(),
            at,
        )
    }

    /// Updates occupancy from a top-level `assistant` `message.usage` (caller must ignore nested
    /// helper/subagent messages).
    pub(super) fn on_assistant(&mut self, msg: &Value, at: &str) -> Option<Value> {
        let inner = msg.get("message")?;
        if let Some(m) = clean_model(
            inner
                .get("model")
                .and_then(Value::as_str)
                .map(str::to_owned),
        ) {
            self.model = Some(m);
        }
        let usage = inner.get("usage")?.as_object()?;
        let (input, cache_read, cache_write) = parse_token_breakdown(usage)?;
        let occupied = input.saturating_add(cache_read).saturating_add(cache_write);
        if occupied == 0 {
            return None;
        }
        let model = self.model.clone();
        let (max_tokens, estimated) = match &self.cached_window {
            Some((cached_model, w)) if *cached_model == model || model.is_none() => (*w, false),
            _ => (fallback_context_window(model.as_deref()), true),
        };
        self.updated_in_turn = true;
        Some(self.store(
            occupied,
            max_tokens,
            Some(input),
            Some(cache_read),
            Some(cache_write),
            model,
            estimated,
            at,
        ))
    }

    /// Refines the context window from `result.modelUsage` or falls back to `result.usage` when
    /// no per-step update arrived during the turn.
    /// Updates context occupancy on the turn `result` line, refining the context window from
    /// `modelUsage` when present or recording single-turn fallback usage when no per-step update
    /// arrived during the turn.
    pub(super) fn on_result(&mut self, msg: &Value, at: &str) -> Option<Value> {
        if let Some(m) = clean_model(msg.get("model").and_then(Value::as_str).map(str::to_owned)) {
            self.model = Some(m);
        }
        let windows = parse_model_windows(msg);
        let resolved = select_model_window(&windows, self.model.as_deref());
        if let Some((ref m, w)) = resolved {
            self.cached_window = Some((Some(m.clone()), w));
        }

        if self.updated_in_turn {
            return self.refine_existing_window(resolved, at);
        }

        self.result_fallback(msg, resolved.as_ref(), at)
    }

    fn refine_existing_window(
        &mut self,
        resolved: Option<(String, u64)>,
        at: &str,
    ) -> Option<Value> {
        let (win_model, win) = resolved?;
        let current = self.snapshot.as_ref()?.as_object()?.clone();
        let used = current
            .get("usedTokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let cur_max = current
            .get("maxTokens")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let cur_est = current
            .get("estimated")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let input = current.get("inputTokens").and_then(Value::as_u64);
        let cache_read = current.get("cacheReadTokens").and_then(Value::as_u64);
        let cache_write = current.get("cacheWriteTokens").and_then(Value::as_u64);
        let next_model = clean_model(Some(win_model)).or_else(|| self.model.clone());
        let cur_model = current
            .get("model")
            .and_then(Value::as_str)
            .map(str::to_owned);
        if cur_max == win && !cur_est && cur_model == next_model {
            return None;
        }
        self.model.clone_from(&next_model);
        Some(self.store(
            used,
            win,
            input,
            cache_read,
            cache_write,
            next_model,
            false,
            at,
        ))
    }

    fn result_fallback(
        &mut self,
        msg: &Value,
        resolved: Option<&(String, u64)>,
        at: &str,
    ) -> Option<Value> {
        let num_turns = msg
            .get("num_turns")
            .or_else(|| msg.get("numTurns"))
            .and_then(Value::as_u64);
        if num_turns.is_some_and(|n| n > 1) {
            return None;
        }
        let usage = msg.get("usage")?.as_object()?;
        let (occupied, input, cache_read, cache_write) = fallback_usage_tokens(usage);
        if occupied == 0 {
            return None;
        }
        let usage_window = usage
            .get("context_window")
            .and_then(Value::as_u64)
            .filter(|&w| w > 0);
        let model = resolved
            .and_then(|(m, _)| clean_model(Some(m.clone())))
            .or_else(|| self.model.clone());
        let (max_tokens, estimated) = if let Some((_, w)) = resolved {
            (*w, false)
        } else if let Some(w) = usage_window {
            (w, false)
        } else {
            (fallback_context_window(model.as_deref()), true)
        };
        Some(self.store(
            occupied,
            max_tokens,
            input,
            cache_read,
            cache_write,
            model,
            estimated,
            at,
        ))
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "builds one wire RoomContextUsage JSON object without duplicating field formatting"
    )]
    fn store(
        &mut self,
        used_tokens: u64,
        max_tokens: u64,
        input_tokens: Option<u64>,
        cache_read_tokens: Option<u64>,
        cache_write_tokens: Option<u64>,
        model: Option<String>,
        estimated: bool,
        at: &str,
    ) -> Value {
        let percent = percent_of(used_tokens, max_tokens);
        let mut obj = Map::new();
        obj.insert("usedTokens".to_owned(), json!(used_tokens));
        obj.insert("maxTokens".to_owned(), json!(max_tokens));
        obj.insert("percent".to_owned(), json!(percent));
        if let Some(v) = input_tokens {
            obj.insert("inputTokens".to_owned(), json!(v));
        }
        if let Some(v) = cache_read_tokens {
            obj.insert("cacheReadTokens".to_owned(), json!(v));
        }
        if let Some(v) = cache_write_tokens {
            obj.insert("cacheWriteTokens".to_owned(), json!(v));
        }
        if let Some(m) = model {
            obj.insert("model".to_owned(), json!(m));
        }
        obj.insert("estimated".to_owned(), json!(estimated));
        if let Some(compacted) = &self.compacted_at {
            obj.insert("compactedAt".to_owned(), json!(compacted));
        }
        obj.insert("updatedAt".to_owned(), json!(at));
        let val = Value::Object(obj);
        self.snapshot = Some(val.clone());
        val
    }
}

fn clean_model(model: Option<String>) -> Option<String> {
    model.map(|m| m.trim().to_owned()).filter(|m| !m.is_empty())
}

fn fallback_usage_tokens(
    usage: &Map<String, Value>,
) -> (u64, Option<u64>, Option<u64>, Option<u64>) {
    if let Some((i, cr, cw)) = parse_token_breakdown(usage) {
        let sum = i.saturating_add(cr).saturating_add(cw);
        if sum > 0 {
            return (sum, Some(i), Some(cr), Some(cw));
        }
    }
    let total = usage
        .get("total_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let out = usage
        .get("output_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    (total.saturating_sub(out), None, None, None)
}

fn parse_token_breakdown(usage: &Map<String, Value>) -> Option<(u64, u64, u64)> {
    let has_any = [
        "input_tokens",
        "cache_read_input_tokens",
        "cache_creation_input_tokens",
    ]
    .iter()
    .any(|k| usage.contains_key(*k));
    if !has_any {
        return None;
    }
    let n = |k: &str| usage.get(k).and_then(Value::as_u64).unwrap_or(0);
    Some((
        n("input_tokens"),
        n("cache_read_input_tokens"),
        n("cache_creation_input_tokens"),
    ))
}

fn parse_model_windows(msg: &Value) -> BTreeMap<String, u64> {
    let mut windows = BTreeMap::new();
    let Some(map) = msg
        .get("modelUsage")
        .or_else(|| msg.get("model_usage"))
        .and_then(Value::as_object)
    else {
        return windows;
    };
    for (name, entry) in map {
        let Some(window) = entry
            .get("contextWindow")
            .or_else(|| entry.get("context_window"))
            .and_then(Value::as_u64)
            .filter(|&w| w > 0)
        else {
            continue;
        };
        windows.insert(name.clone(), window);
    }
    windows
}

fn select_model_window(
    windows: &BTreeMap<String, u64>,
    preferred: Option<&str>,
) -> Option<(String, u64)> {
    if windows.is_empty() {
        return None;
    }
    if let Some(pref) = preferred.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(&w) = windows.get(pref) {
            return Some((pref.to_owned(), w));
        }
        let pref_lower = pref.to_ascii_lowercase();
        if let Some((k, &w)) = windows
            .iter()
            .find(|(k, _)| k.to_ascii_lowercase() == pref_lower)
        {
            return Some((k.clone(), w));
        }
        if let Some((k, &w)) = windows.iter().find(|(k, _)| {
            let kl = k.to_ascii_lowercase();
            kl.starts_with(&pref_lower) || pref_lower.starts_with(&kl)
        }) {
            return Some((k.clone(), w));
        }
    }
    if windows.len() == 1 {
        return windows.iter().next().map(|(k, &w)| (k.clone(), w));
    }
    windows
        .iter()
        .find(|(k, _)| !k.to_ascii_lowercase().contains("haiku"))
        .or_else(|| windows.iter().next())
        .map(|(k, &w)| (k.clone(), w))
}

pub(super) fn percent_of(used_tokens: u64, max_tokens: u64) -> u8 {
    if max_tokens == 0 {
        return 0;
    }
    let used = u128::from(used_tokens);
    let max = u128::from(max_tokens);
    let rounded = (used.saturating_mul(100).saturating_add(max / 2)) / max;
    u8::try_from(rounded.min(100)).unwrap_or(100)
}

pub(super) fn fallback_context_window(model: Option<&str>) -> u64 {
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
    fn matches_core_percent_and_fallback_rules() {
        for (used, max) in [
            (0, 0),
            (0, 200_000),
            (1_000, 200_000),
            (45_143, 200_000),
            (250_000, 200_000),
        ] {
            assert_eq!(
                percent_of(used, max),
                opensecond_core::room_context::percent_of(used, max)
            );
        }
        for model in [
            None,
            Some("claude-opus-5-5"),
            Some("claude-opus-5-5[1m]"),
            Some("gemini-pro-orchestrator-neon"),
            Some("gemini-1.5-pro"),
            Some("gpt-4.1"),
            Some("gpt-5"),
            Some("o3-mini"),
            Some("gpt-4o"),
            Some("unknown"),
        ] {
            assert_eq!(
                fallback_context_window(model),
                opensecond_core::room_context::fallback_context_window(model)
            );
        }
    }

    #[test]
    fn tracks_assistant_steps_refines_window_and_handles_compaction() {
        let mut tracker = ContextTracker::default();
        tracker.begin_turn();
        let step = tracker
            .on_assistant(
                &json!({
                    "type": "assistant",
                    "parent_tool_use_id": null,
                    "message": {
                        "model": "claude-opus-5-5",
                        "usage": {
                            "input_tokens": 2,
                            "cache_creation_input_tokens": 33_373,
                            "cache_read_input_tokens": 11_768
                        }
                    }
                }),
                "2026-12-03T12:00:00Z",
            )
            .unwrap();
        assert_eq!(step["usedTokens"], 45_143);
        assert_eq!(step["maxTokens"], 200_000);
        assert_eq!(step["percent"], 23);
        assert_eq!(step["estimated"], true);

        let refined = tracker
            .on_result(
                &json!({
                    "type": "result",
                    "modelUsage": {
                        "claude-opus-5-5[1m]": { "contextWindow": 1_000_000 }
                    }
                }),
                "2026-12-03T12:00:05Z",
            )
            .unwrap();
        assert_eq!(refined["usedTokens"], 45_143);
        assert_eq!(refined["maxTokens"], 1_000_000);
        assert_eq!(refined["percent"], 5);
        assert_eq!(refined["estimated"], false);

        let compacted = tracker.on_compacted(
            &json!({
                "type": "system",
                "subtype": "compact_boundary",
                "compactMetadata": { "trigger": "auto", "postTokens": 14_112 }
            }),
            "2026-12-03T12:01:00Z",
        );
        assert_eq!(compacted["usedTokens"], 14_112);
        assert_eq!(compacted["maxTokens"], 1_000_000);
        assert_eq!(compacted["percent"], 1);
        assert_eq!(compacted["compactedAt"], "2026-12-03T12:01:00Z");
        assert!(compacted.get("inputTokens").is_none());
    }
}

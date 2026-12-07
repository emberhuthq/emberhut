//! Profile synthesis and fast in-memory `before_turn_context` matching (`ADR 0034` & `0042`).

use std::borrow::Cow;
use std::collections::HashSet;

use emberhut_core::memory::cut;
use emberhut_core::memory::facts::Fact;
use emberhut_core::memory::forget::fold;
use emberhut_core::memory::profile::{self, PROFILE_TOKENS, eligible, file, slice, tokens};
use emberhut_core::memory::recall::is_stop_word;
use emberhut_plugin_sdk::{ContextFrame, TurnContextInput};

use crate::MEMORY_PLUGIN_ID;
use crate::dto::{MemoryConfigView, MemoryCueView};

const TURN_CONTEXT_PRIORITY: u16 = 80;
const MAX_MATCHED_FACTS: usize = 4;
const MAX_CUES: usize = 6;
const MAX_FACT_SNIPPET_CHARS: usize = 200;
const MAX_CUE_SNIPPET_CHARS: usize = 240;

/// Synthesized profile artifact ready for prompt injection or `_profile.md` persistence.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProfileRender {
    /// Compact markdown lines grouped by category, or empty when no facts fit.
    pub body: String,
    /// Full `_profile.md` contents including header comment.
    pub file_markdown: String,
    /// Count of facts eligible under ADR 0034 rules for `today`.
    pub eligible_facts: usize,
    /// Estimated token cost (`chars / 4`) of `body`.
    pub estimated_tokens: usize,
}

/// Full prompt profile bundle including optional per-project slice.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PromptProfileRender {
    /// Core owner profile synthesis.
    pub profile: ProfileRender,
    /// Optional project-specific slice for the current room's project.
    pub project_slice: String,
    /// Full prompt string matching `ProfileService::for_prompt`.
    pub prompt_section: String,
}

/// Builds the owner profile and `_profile.md` document for `today` (`YYYY-MM-DD`).
#[must_use]
pub fn build_profile(facts: &[Fact], today: &str) -> ProfileRender {
    let body = profile::profile(facts, today);
    let file_markdown = file(&body, today);
    let eligible_facts = facts.iter().filter(|fact| eligible(fact, today)).count();
    let estimated_tokens = if body.is_empty() { 0 } else { tokens(&body) };
    ProfileRender {
        body,
        file_markdown,
        eligible_facts,
        estimated_tokens,
    }
}

/// Builds the full system-prompt profile block (and optional project slice) for `today`.
#[must_use]
pub fn build_prompt_profile(
    facts: &[Fact],
    project_name: Option<&str>,
    today: &str,
) -> PromptProfileRender {
    let profile_render = build_profile(facts, today);
    let mut prompt_section = if profile_render.body.is_empty() {
        "About the user: nothing kept yet. Keep what will matter later with fact_set.".to_owned()
    } else {
        format!(
            "About the user (what you always know, made from your facts within {PROFILE_TOKENS} \
             tokens; each line's fact id is in brackets, `facts` has the rest, and recall finds \
             what was said):\n{}",
            profile_render.body
        )
    };

    let project_slice = match project_name.filter(|name| !name.trim().is_empty()) {
        Some(name) => slice(facts, name, today),
        None => String::new(),
    };
    if let Some(name) = project_name.filter(|name| !name.trim().is_empty())
        && !project_slice.is_empty()
    {
        prompt_section.push_str("\n\nThis room's project, ");
        prompt_section.push_str(name);
        prompt_section.push_str(": the facts kept for it:\n");
        prompt_section.push_str(&project_slice);
    }

    PromptProfileRender {
        profile: profile_render,
        project_slice,
        prompt_section,
    }
}

/// Filters `facts` down to those currently eligible under ADR 0034 visibility rules.
#[must_use]
pub fn collect_eligible_facts(facts: &[Fact], today: &str) -> Vec<Fact> {
    facts
        .iter()
        .filter(|fact| eligible(fact, today))
        .cloned()
        .collect()
}

/// Builds a bounded [`ContextFrame`] strictly from in-memory cues and pre-filtered eligible facts.
///
/// Designed as a zero-I/O sub-millisecond fast path for `before_turn_context`:
/// - Returns `None` when disabled, on `"Event:"` turns, or when `remaining_token_budget == 0`.
/// - Returns `None` when neither active cues nor keyword-matched eligible facts exist (preserving
///   exact prompts on idle workspaces).
#[must_use]
pub fn build_turn_context_frame(
    input: &TurnContextInput,
    config: &MemoryConfigView,
    cues: &[MemoryCueView],
    eligible_facts: &[Fact],
) -> Option<ContextFrame> {
    if !config.turn_context_enabled || input.remaining_token_budget == 0 {
        return None;
    }
    if input.prompt_preview.trim_start().starts_with("Event:") {
        return None;
    }

    let mut active_cues: Vec<&MemoryCueView> = cues
        .iter()
        .filter(|cue| {
            cue.include_in_context
                && cue
                    .room_id
                    .is_none_or(|room_id| room_id == input.room.get())
        })
        .collect();
    active_cues.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.cue_id.cmp(&b.cue_id))
    });

    let matched_facts = if config.auto_match_facts {
        match_facts_to_prompt(&input.prompt_preview, eligible_facts)
    } else {
        Vec::new()
    };

    if active_cues.is_empty() && matched_facts.is_empty() {
        return None;
    }

    let budget = usize::try_from(
        config
            .context_token_budget
            .min(input.remaining_token_budget),
    )
    .unwrap_or(0);
    if budget < 8 {
        return None;
    }

    let header = "Memory cues & matched context:".to_owned();
    let mut used = tokens(&header) + 1;
    if used > budget {
        return None;
    }

    let mut lines = vec![header];
    for cue in active_cues.into_iter().take(MAX_CUES) {
        let body = cue.content.split_whitespace().collect::<Vec<_>>().join(" ");
        let line = format!(
            "- [cue:{}] {}: {}",
            cue.cue_id,
            cue.title,
            cut(&body, MAX_CUE_SNIPPET_CHARS)
        );
        let cost = tokens(&line) + 1;
        if used + cost > budget {
            continue;
        }
        used += cost;
        lines.push(line);
    }

    for fact in matched_facts {
        let body = fact.text.split_whitespace().collect::<Vec<_>>().join(" ");
        let now_note = fact
            .now
            .as_deref()
            .filter(|n| !n.trim().is_empty())
            .map_or_else(String::new, |n| format!(" (now: {})", cut(n.trim(), 90)));
        let line = format!(
            "- [fact:{}] {}: {}{}",
            fact.id,
            fact.title,
            cut(&body, MAX_FACT_SNIPPET_CHARS),
            now_note
        );
        let cost = tokens(&line) + 1;
        if used + cost > budget {
            continue;
        }
        used += cost;
        lines.push(line);
    }

    if lines.len() == 1 {
        return None;
    }

    let content = lines.join("\n");
    let estimated_tokens = u32::try_from(tokens(&content)).unwrap_or(u32::MAX);
    Some(ContextFrame {
        id: format!("memory-room-{}", input.room.get()),
        source_plugin: Cow::Borrowed(MEMORY_PLUGIN_ID),
        priority: TURN_CONTEXT_PRIORITY,
        estimated_tokens,
        content,
        ttl_turns: 1,
    })
}

fn match_facts_to_prompt<'a>(prompt: &str, eligible_facts: &'a [Fact]) -> Vec<&'a Fact> {
    if eligible_facts.is_empty() {
        return Vec::new();
    }
    let prompt_folded = fold(prompt);
    let query_tokens = significant_tokens(&prompt_folded);
    if query_tokens.is_empty() && prompt_folded.chars().count() < 4 {
        return Vec::new();
    }

    let mut scored: Vec<(usize, bool, &Fact)> = Vec::new();
    for fact in eligible_facts {
        let title_folded = fold(&fact.title);
        let title_hit = title_folded.chars().count() >= 4
            && contains_whole_phrase(&prompt_folded, &title_folded);

        let haystack = fold(&format!(
            "{} {} {}",
            fact.title,
            fact.text,
            fact.now.as_deref().unwrap_or_default()
        ));
        let fact_words: HashSet<String> = significant_tokens(&haystack).into_iter().collect();
        let keyword_hits = query_tokens
            .iter()
            .filter(|token| fact_words.contains(token.as_str()))
            .count();

        if title_hit || keyword_hits >= 2 {
            let pinned = fact.profile.as_deref() == Some("pin");
            let score = keyword_hits + usize::from(title_hit) * 3;
            scored.push((score, pinned, fact));
        }
    }

    scored.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| b.0.cmp(&a.0))
            .then_with(|| b.2.updated.cmp(&a.2.updated))
            .then_with(|| a.2.id.cmp(&b.2.id))
    });
    scored
        .into_iter()
        .take(MAX_MATCHED_FACTS)
        .map(|(_, _, fact)| fact)
        .collect()
}

fn significant_tokens(folded_text: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for token in folded_text.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
        if token.chars().count() < 3 || is_stop_word(token) {
            continue;
        }
        if seen.insert(token.to_owned()) {
            out.push(token.to_owned());
        }
    }
    out
}

fn contains_whole_phrase(haystack: &str, needle: &str) -> bool {
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(needle) {
        let abs = start + pos;
        let before_ok = abs == 0
            || haystack[..abs]
                .chars()
                .next_back()
                .is_none_or(|c| !c.is_alphanumeric());
        let after = abs + needle.len();
        let after_ok = after == haystack.len()
            || haystack[after..]
                .chars()
                .next()
                .is_none_or(|c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        start = abs + needle.len();
    }
    false
}

#[cfg(test)]
mod tests {
    use emberhut_core::{MessageId, RoomId};

    use super::*;

    fn default_config() -> MemoryConfigView {
        MemoryConfigView {
            turn_context_enabled: true,
            after_turn_learning_enabled: true,
            signal_observation_enabled: true,
            auto_match_facts: true,
            context_token_budget: 320,
        }
    }

    #[test]
    fn idle_workspace_and_events_emit_no_context_frame() {
        let input = TurnContextInput {
            room: RoomId::MAIN,
            message_id: MessageId::new(1),
            prompt_preview: "Hello".to_owned(),
            active_task_id: None,
            remaining_token_budget: 500,
        };
        assert!(build_turn_context_frame(&input, &default_config(), &[], &[]).is_none());

        let cue = MemoryCueView {
            cue_id: "cue-1".to_owned(),
            title: "Prefer short summaries".to_owned(),
            content: "Keep status replies under 4 lines".to_owned(),
            fact_id: None,
            room_id: None,
            priority: 90,
            include_in_context: true,
            source: "manual".to_owned(),
            created_at: 1,
            updated_at: 1,
        };
        let event_input = TurnContextInput {
            prompt_preview: "Event: - [note] mail arrived".to_owned(),
            ..input
        };
        assert!(build_turn_context_frame(&event_input, &default_config(), &[cue], &[]).is_none());
    }

    #[test]
    fn matches_confirmed_fact_by_title_or_keywords() {
        let fact = Fact {
            id: "people/dr-rami".to_owned(),
            category: "people".to_owned(),
            title: "Dr. Rami".to_owned(),
            text: "The owner's dentist in Amman".to_owned(),
            pending: false,
            ..Fact::default()
        };
        let input = TurnContextInput {
            room: RoomId::MAIN,
            message_id: MessageId::new(2),
            prompt_preview: "Please reschedule my appointment with Dr. Rami".to_owned(),
            active_task_id: None,
            remaining_token_budget: 400,
        };
        let frame = build_turn_context_frame(&input, &default_config(), &[], &[fact]).unwrap();
        assert_eq!(frame.source_plugin, MEMORY_PLUGIN_ID);
        assert!(frame.content.contains("[fact:people/dr-rami]"));
        assert!(frame.content.contains("dentist"));
    }
}

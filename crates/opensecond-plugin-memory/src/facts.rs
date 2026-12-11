//! Pure facts domain orchestration, ADR 0034 write-trust enforcement, and DTO mapping.

use opensecond_core::agents::AgentId;
use opensecond_core::memory::facts::{
    CATEGORIES, Fact, PEOPLE, free_id, origin, person_name, plain, slug,
};
use opensecond_core::memory::forget::Tombstone;

use crate::dto::MemoryFactsStatsView;

/// What the assistant is told when it tries to keep what the owner forgot.
pub const FORGOTTEN: &str = "The owner asked to forget this, so it is not kept. Don't save it \
again unless the owner tells you to.";

/// What a change does to the project a fact belongs to.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum ProjectChange {
    /// Left as it was.
    #[default]
    Keep,
    /// Shared by every room again.
    Shared,
    /// This project's (by name).
    In(String),
}

impl ProjectChange {
    /// The change a given project name asks for: none or empty is shared.
    #[must_use]
    pub fn given(project: Option<&str>) -> Self {
        match project {
            Some(name) if !name.is_empty() => Self::In(name.to_owned()),
            _ => Self::Shared,
        }
    }
}

/// A fact to keep: new (no id, or a title its category doesn't have yet) or changed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SetFact {
    /// The fact's id; none: the fact with this title in its category, or a new one.
    pub id: Option<String>,
    /// One of the categories.
    pub category: String,
    /// A few words.
    pub title: String,
    /// One or two sentences.
    pub text: String,
    /// Where it came from; none: what it had.
    pub source: Option<String>,
    /// The project it belongs to.
    pub project: ProjectChange,
    /// Who puts it there ([`origin`]), as the server decides; none: what it had (a new fact:
    /// the assistant).
    pub origin: Option<String>,
    /// Where in the record it was said; none: what it had.
    pub from: Option<String>,
    /// It waits for the owner to confirm it. A pending change to a fact the owner has
    /// confirmed is kept apart, as a new fact, so the confirmed one stays as it is.
    pub pending: bool,
}

/// A person's card to keep: found by id, by a chat that is theirs, or by name; made if new.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SetPerson {
    /// The card's id.
    pub id: Option<String>,
    /// The person's name (a description after it is cut off).
    pub who: Option<String>,
    /// What is going on with them now, rewritten whole.
    pub now: Option<String>,
    /// A chat that is theirs, added to their chats.
    pub chat: Option<String>,
    /// Whether their messages wake the assistant at once; none: as it was.
    pub important: Option<bool>,
    /// The project they belong to.
    pub project: ProjectChange,
}

/// Planned atomic write output for `FactService::set_fact`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlannedFactWrite {
    /// Assigned or preserved fact identifier (`category/slug`).
    pub id: String,
    /// Full materialized [`Fact`] ready for serialization.
    pub fact: Fact,
    /// Old fact id whose markdown file should be removed after moving categories/titles.
    pub remove_old_id: Option<String>,
}

/// Planned atomic write output for `FactService::set_person`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlannedPersonWrite {
    /// Assigned or preserved card identifier (`people/slug`).
    pub id: String,
    /// Full materialized person [`Fact`] ready for serialization.
    pub fact: Fact,
}

/// Converts a core [`Fact`] into its wire representation (`opensecond_api::facts::Fact`).
#[must_use]
pub fn fact_to_api(fact: Fact) -> opensecond_api::facts::Fact {
    opensecond_api::facts::Fact {
        id: opensecond_api::ids::FactId::new(fact.id),
        category: opensecond_api::facts::FactCategory::from(fact.category),
        title: fact.title,
        text: fact.text,
        source: fact.source,
        updated: opensecond_api::time::Timestamp::from(fact.updated),
        now: fact.now,
        now_at: fact.now_at.map(opensecond_api::time::Timestamp::from),
        chats: fact.chats,
        important: fact.important,
        project: fact.project,
        origin: fact.origin,
        from: fact.from,
        pending: fact.pending,
        profile: fact.profile,
    }
}

/// Returns `true` when `category` belongs to a configured agent (`agent-<id>`).
#[must_use]
pub fn is_agent_category(category: &str) -> bool {
    AgentId::from_facts_category(category).is_some()
}

/// Extracts the agent-specific category prefix (`agent-<id>`) from a fact id, if applicable.
#[must_use]
pub fn agent_category_of(id: &str) -> Option<&str> {
    id.split_once('/')
        .map(|(category, _)| category)
        .filter(|category| is_agent_category(category))
}

/// Validates a fact category against standard owner categories and agent-scoped categories.
///
/// # Errors
///
/// Returns the caller-facing refusal message when `category` is unknown.
pub fn validate_category(category: &str) -> Result<(), String> {
    if CATEGORIES.contains(&category) || is_agent_category(category) {
        Ok(())
    } else {
        Err(format!("category must be one of {}", CATEGORIES.join(", ")))
    }
}

/// Normalizes and validates an owner profile override (`"pin"`, `"hide"`, or empty/`None`).
///
/// # Errors
///
/// Returns the caller-facing refusal message for unsupported values.
pub fn validate_profile_say(say: Option<&str>) -> Result<Option<String>, String> {
    match say.filter(|value| !value.is_empty()) {
        None => Ok(None),
        Some(value @ ("pin" | "hide")) => Ok(Some(value.to_owned())),
        Some(other) => Err(format!("profile must be pin, hide or empty, not {other}")),
    }
}

/// Resolves the updated project field from `change` and the prior value `was`.
#[must_use]
pub fn apply_project_change(change: ProjectChange, was: Option<String>) -> Option<String> {
    match change {
        ProjectChange::Keep => was,
        ProjectChange::Shared => None,
        ProjectChange::In(name) => Some(name),
    }
}

/// Checks ADR 0034 tombstone rules: non-owner writes matching a forgotten tombstone are refused.
///
/// # Errors
///
/// Returns [`FORGOTTEN`] when a non-owner write matches any tombstone.
pub fn check_forgotten(
    title: &str,
    text: &str,
    write_origin: Option<&str>,
    tombstones: &[Tombstone],
) -> Result<(), String> {
    if write_origin == Some(origin::OWNER) || tombstones.is_empty() {
        return Ok(());
    }
    let said = format!("{title}\n{text}");
    if tombstones.iter().any(|tomb| tomb.matches(&said)) {
        return Err(FORGOTTEN.to_owned());
    }
    Ok(())
}

/// Plans an ADR 0034-compliant fact write (`set_fact`) without performing disk I/O.
///
/// # Errors
///
/// Returns a caller-facing refusal reason for invalid category, forgotten tombstone match, or
/// missing explicit `id`.
pub fn plan_fact_write(
    change: &SetFact,
    existing_in_scope: &[Fact],
    tombstones: &[Tombstone],
    file_exists: impl Fn(&str) -> bool,
) -> Result<PlannedFactWrite, String> {
    validate_category(&change.category)?;
    check_forgotten(
        &change.title,
        &change.text,
        change.origin.as_deref(),
        tombstones,
    )?;

    let old = match change.id.as_deref().filter(|id| !id.is_empty()) {
        Some(id) => Some(
            existing_in_scope
                .iter()
                .find(|fact| fact.id == id)
                .cloned()
                .ok_or_else(|| format!("no fact {id}"))?,
        ),
        None => existing_in_scope
            .iter()
            .find(|fact| {
                fact.category == change.category && plain(&fact.title) == plain(&change.title)
            })
            .cloned(),
    };

    // A pending change to a confirmed fact stays separate so the confirmed fact remains intact.
    let old = old.filter(|existing| !change.pending || existing.pending);

    let id = match &old {
        Some(existing)
            if existing.category == change.category
                && slug(&existing.title) == slug(&change.title) =>
        {
            existing.id.clone()
        }
        _ => free_id(
            &change.category,
            &change.title,
            old.as_ref().map(|existing| existing.id.as_str()),
            file_exists,
        ),
    };

    let remove_old_id = old
        .as_ref()
        .filter(|existing| existing.id != id)
        .map(|existing| existing.id.clone());

    let was = old.unwrap_or_default();
    let fact = Fact {
        id: id.clone(),
        category: change.category.clone(),
        title: change.title.clone(),
        text: change.text.clone(),
        source: change.source.clone().unwrap_or_else(|| was.source.clone()),
        project: apply_project_change(change.project.clone(), was.project.clone()),
        origin: change
            .origin
            .clone()
            .or_else(|| was.origin.clone())
            .or_else(|| Some(origin::ASSISTANT.to_owned())),
        from: change.from.clone().or_else(|| was.from.clone()),
        pending: change.pending,
        ..was
    };

    Ok(PlannedFactWrite {
        id,
        fact,
        remove_old_id,
    })
}

/// Plans an update or creation for a `people/*` card (`set_person`) without performing disk I/O.
///
/// # Errors
///
/// Returns a caller-facing refusal reason for an unknown card `id` or a new card missing `who`.
pub fn plan_person_write(
    mut change: SetPerson,
    people_facts: &[Fact],
    now: &str,
    file_exists: impl Fn(&str) -> bool,
) -> Result<PlannedPersonWrite, String> {
    if let Some(who) = change.who.as_mut().filter(|who| !who.is_empty()) {
        *who = person_name(who);
    }

    let by_id = change
        .id
        .as_deref()
        .and_then(|id| people_facts.iter().find(|fact| fact.id == id));
    let by_chat = || {
        change
            .chat
            .as_deref()
            .filter(|chat| !chat.is_empty())
            .and_then(|chat| find_person_by_chat(people_facts, chat))
    };
    let by_name = || {
        change
            .who
            .as_deref()
            .filter(|who| !who.is_empty())
            .and_then(|who| {
                people_facts
                    .iter()
                    .find(|fact| plain(&fact.title) == plain(who))
            })
    };

    let old = by_id.or_else(by_chat).or_else(by_name).cloned();
    if let Some(id) = change.id.as_deref().filter(|id| !id.is_empty())
        && old.is_none()
    {
        return Err(format!("no person {id}"));
    }

    let who = change.who.as_deref().map_or_default(str::trim);
    if old.is_none() && who.is_empty() {
        return Err("a new person needs who".to_owned());
    }

    let id = match &old {
        Some(existing) => existing.id.clone(),
        None => free_id(PEOPLE, who, None, file_exists),
    };

    let mut chats = old
        .as_ref()
        .and_then(|existing| existing.chats.clone())
        .unwrap_or_default();
    if let Some(chat) = change.chat.filter(|chat| !chat.is_empty())
        && !chats.contains(&chat)
    {
        chats.push(chat);
    }

    let was = old.unwrap_or_default();
    let mut fact = Fact {
        id: id.clone(),
        category: PEOPLE.to_owned(),
        title: if was.title.is_empty() {
            who.to_owned()
        } else {
            was.title.clone()
        },
        chats: Some(chats),
        important: match change.important {
            Some(true) => Some(true),
            Some(false) => None,
            None => was.important,
        },
        project: apply_project_change(change.project, was.project.clone()),
        ..was
    };
    if let Some(running) = change.now {
        fact.now = Some(running);
        fact.now_at = Some(now.to_owned());
    }

    Ok(PlannedPersonWrite { id, fact })
}

/// Finds the first person card in `people_facts` linked to `chat`.
#[must_use]
pub fn find_person_by_chat<'a>(people_facts: &'a [Fact], chat: &str) -> Option<&'a Fact> {
    people_facts.iter().find(|fact| {
        fact.chats
            .as_ref()
            .is_some_and(|chats| chats.iter().any(|known| known == chat))
    })
}

/// Aggregates ADR 0034 fact breakdown metrics for status reporting.
#[must_use]
pub fn summarize_facts(facts: &[Fact], tombstones_count: usize) -> MemoryFactsStatsView {
    let mut confirmed = 0;
    let mut pending = 0;
    let mut pinned = 0;
    let mut hidden = 0;
    let mut sensitive = 0;
    for fact in facts {
        if fact.pending {
            pending += 1;
        } else {
            confirmed += 1;
        }
        match fact.profile.as_deref() {
            Some("pin") => pinned += 1,
            Some("hide") => hidden += 1,
            _ => {}
        }
        if fact.is_sensitive() {
            sensitive += 1;
        }
    }
    MemoryFactsStatsView {
        total: facts.len(),
        confirmed,
        pending,
        pinned,
        hidden,
        sensitive,
        tombstones: tombstones_count,
    }
}

#[cfg(test)]
mod tests {
    use opensecond_core::memory::forget::distinctive;

    use super::*;

    #[test]
    fn plan_fact_write_preserves_confirmed_fact_when_pending_arrives() {
        let confirmed = Fact {
            id: "preferences/orders".to_owned(),
            category: "preferences".to_owned(),
            title: "Orders".to_owned(),
            text: "Standard terms".to_owned(),
            origin: Some(origin::ASSISTANT.to_owned()),
            pending: false,
            ..Fact::default()
        };
        let planned = plan_fact_write(
            &SetFact {
                category: "preferences".to_owned(),
                title: "Orders".to_owned(),
                text: "Pay upfront".to_owned(),
                origin: Some(origin::MESSAGE.to_owned()),
                pending: true,
                ..SetFact::default()
            },
            std::slice::from_ref(&confirmed),
            &[],
            |id| id == "preferences/orders",
        )
        .unwrap();

        assert_eq!(planned.id, "preferences/orders-2");
        assert!(planned.fact.pending);
        assert_eq!(planned.remove_old_id, None);
    }

    #[test]
    fn check_forgotten_refuses_non_owner_but_allows_owner() {
        let (words, keys) = distinctive("ferritin iron tablets", |_| {
            opensecond_core::memory::forget::Rarity::Key
        });
        let tomb = Tombstone::new("2026-12-06T10:00:00Z", &words, &keys);
        let err = check_forgotten(
            "Iron",
            "Ferritin is low; takes iron tablets",
            Some(origin::ASSISTANT),
            std::slice::from_ref(&tomb),
        )
        .unwrap_err();
        assert_eq!(err, FORGOTTEN);
        assert!(
            check_forgotten(
                "Iron",
                "Ferritin is low; takes iron tablets",
                Some(origin::OWNER),
                &[tomb],
            )
            .is_ok()
        );
    }
}

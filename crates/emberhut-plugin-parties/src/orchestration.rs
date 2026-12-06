//! Pure Parties domain orchestration, wire formatting, and supervisor response parsing
//! delegated by both `PartiesPlugin` and the backwards-compatible `PartyService` kernel shim.

use std::collections::HashSet;
use std::time::Duration;

use emberhut_api::party as api;
use emberhut_core::party::{self, MessageKind, NewPartyMessage, Party, PartyMessage, Persona};
use emberhut_plugin_sdk::timestamp_to_api;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Why a running party was paused at server start-up.
pub const RESTARTED: &str = "The server restarted";

/// Maximum interval between streaming `speaking` updates to live watchers.
pub const SPEAKING_EVERY: Duration = Duration::from_millis(120);

/// Maximum number of parties returned by `GET /api/parties`.
pub const LIST_LIMIT: u64 = 200;

/// A persona the person casts.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewPersona {
    /// The name.
    #[serde(default)]
    pub name: String,
    /// Who they are; blank gets a stock role.
    #[serde(default)]
    pub role: String,
    /// The model; unknown gets the default.
    #[serde(default)]
    pub model: String,
}

/// `POST /api/parties`: a new party, which starts talking at once.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPartyRequest {
    /// The topic or opening line (at most 4,000 characters).
    #[serde(default)]
    pub topic: String,
    /// 2 to 5 personas, each with a name of its own.
    #[serde(default)]
    pub personas: Vec<NewPersona>,
    /// A title; none takes the topic.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The turn cap, 1 to 100 (12 when left out).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_turns: Option<f64>,
    /// The token cap, 5,000 to 2,000,000 (150,000 when left out).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<f64>,
}

/// `POST /api/parties/{id}/say`: the person's words join the talk (`say`), or become a direction
/// everyone follows (`steer`). A party that waits starts again to answer them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SayRequest {
    /// What they say (at most 4,000 characters).
    #[serde(default)]
    pub text: String,
    /// `say` (the default) or `steer`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

/// Maps wire `kind` string (`"steer"` vs default `"say"`) into [`MessageKind`].
#[must_use]
pub fn parse_message_kind(kind: &str) -> MessageKind {
    if kind == "steer" {
        MessageKind::Steer
    } else {
        MessageKind::Say
    }
}

/// Default party caps and persona model when no plugin configuration overrides them.
#[must_use]
pub fn default_party_defaults() -> api::PartyDefaults {
    api::PartyDefaults {
        max_turns: party::DEFAULT_MAX_TURNS,
        max_tokens: party::DEFAULT_MAX_TOKENS,
        model: party::DEFAULT_MODEL.to_owned(),
    }
}

/// Converts a core [`Persona`] into its API representation.
#[must_use]
pub fn format_persona(p: &Persona) -> api::Persona {
    api::Persona {
        id: emberhut_api::ids::PersonaId::new(p.id.clone()),
        name: p.name.clone(),
        role: p.role.clone(),
        model: p.model.clone(),
        color: p.color.clone(),
    }
}

/// Converts a core [`PartyMessage`] into its API wire shape.
#[must_use]
pub fn format_party_line(m: &PartyMessage) -> api::PartyLine {
    api::PartyLine {
        id: emberhut_api::ids::PartyLineId::new(m.id.get()),
        party: emberhut_api::ids::PartyId::new(m.party.get()),
        who: emberhut_api::ids::PersonaId::new(m.who.clone()),
        name: m.name.clone(),
        kind: m.kind.as_str().into(),
        text: m.text.clone(),
        model: m.model.clone(),
        tokens: m.tokens,
        cost: m.cost,
        cut: m.cut,
        at: timestamp_to_api(m.at),
    }
}

/// Converts a core [`Party`] into its API representation, rounding cost to four decimal places.
#[must_use]
pub fn format_party_view(
    party: &Party,
    speaking: Option<api::Speaking>,
    last: Option<String>,
) -> api::Party {
    api::Party {
        id: emberhut_api::ids::PartyId::new(party.id.get()),
        title: party.title.clone(),
        topic: party.topic.clone(),
        status: party.status.as_str().into(),
        why: party.why.clone(),
        personas: party.personas.iter().map(format_persona).collect(),
        turns: party.turns,
        max_turns: party.max_turns,
        tokens: party.tokens,
        max_tokens: party.max_tokens,
        cost: (party.cost * 10_000.0).round() / 10_000.0,
        created: timestamp_to_api(party.created),
        updated: timestamp_to_api(party.updated),
        speaking,
        last,
    }
}

/// Collects up to 12 unique non-preset personas from recent party casts, newest first.
#[must_use]
pub fn collect_recent_personas(casts: &[Vec<Persona>]) -> Vec<api::Persona> {
    let presets = party::presets();
    let mut seen: HashSet<(String, String)> = presets
        .iter()
        .map(|p| (p.name.clone(), p.role.clone()))
        .collect();
    let mut names = HashSet::new();
    let mut mine = Vec::new();
    for cast in casts {
        for p in cast {
            if mine.len() < 12
                && seen.insert((p.name.clone(), p.role.clone()))
                && names.insert(p.name.to_lowercase())
            {
                mine.push(api::Persona {
                    id: emberhut_api::ids::PersonaId::new(format!("recent{}", mine.len() + 1)),
                    name: p.name.clone(),
                    role: p.role.clone(),
                    model: p.model.clone(),
                    color: String::new(),
                });
            }
        }
    }
    mine
}

/// Assembles `GET /api/parties` response page from formatted parties, recent casts, and defaults.
#[must_use]
pub fn build_parties_page(
    parties: Vec<api::Party>,
    recent: Vec<api::Persona>,
    defaults: api::PartyDefaults,
) -> api::PartiesPage {
    api::PartiesPage {
        parties,
        presets: party::presets().iter().map(format_persona).collect(),
        recent,
        models: party::MODELS
            .iter()
            .map(|m| api::PartyModel {
                id: m.id.to_owned(),
                name: m.name.to_owned(),
                price_in: m.input,
                price_out: m.output,
                note: m.note.to_owned(),
            })
            .collect(),
        defaults: Some(defaults),
    }
}

/// Formats the compact `parties` assistant list output.
#[must_use]
pub fn format_list_text(parties: &[(Party, Option<String>)]) -> String {
    if parties.is_empty() {
        return "No parties yet.".to_owned();
    }
    parties
        .iter()
        .map(|(p, _)| {
            format!(
                "Party {}: {} · {} · {} turns · ${:.2}",
                p.id,
                p.title,
                p.status.as_str(),
                p.turns,
                p.cost
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Formats one party's transcript and summary for the `parties` assistant tool.
#[must_use]
pub fn format_party_text(p: &Party, said: &[PartyMessage]) -> String {
    let why = p
        .why
        .as_ref()
        .map_or_else(String::new, |why| format!(": {why}"));
    format!(
        "Party {}: {} ({}{why}), {}/{} turns, ${:.2}\n\n{}",
        p.id,
        p.title,
        p.status.as_str(),
        p.turns,
        p.max_turns,
        p.cost,
        party::transcript(said, 200)
    )
}

/// Constructs a stored [`NewPartyMessage`] for one persona turn.
#[must_use]
pub fn turn_line(
    who: &Persona,
    text: String,
    tokens: u64,
    cost: f64,
    cut: bool,
) -> NewPartyMessage {
    NewPartyMessage {
        who: who.id.clone(),
        name: who.name.clone(),
        kind: MessageKind::Turn,
        text,
        model: Some(who.model.clone()),
        tokens,
        cost,
        cut,
    }
}

/// Reads the supervisor's JSON decision (`{"next": "<id>", "end": bool}`) from `text`.
#[must_use]
pub fn read_supervisor_pick(text: &str, choices: &[Persona]) -> (Option<Persona>, bool) {
    let json = match (text.find('{'), text.rfind('}')) {
        (Some(from), Some(to)) if from < to => serde_json::from_str::<Value>(&text[from..=to]).ok(),
        _ => None,
    };
    let Some(json) = json else {
        return (None, false);
    };
    let next = json.get("next").and_then(Value::as_str);
    let pick = choices
        .iter()
        .find(|c| Some(c.id.as_str()) == next)
        .cloned();
    (pick, json.get("end").and_then(Value::as_bool) == Some(true))
}

/// Resolves a cast draft from an assistant tool call: a preset name or id alone inherits its role.
#[must_use]
pub fn cast_from_tool(name: &str, role: Option<&str>, model: Option<&str>) -> party::PersonaDraft {
    let preset = party::presets()
        .into_iter()
        .find(|p| p.name.eq_ignore_ascii_case(name) || p.id == name);
    party::PersonaDraft {
        name: preset.as_ref().map_or(name, |p| p.name.as_str()).to_owned(),
        role: role
            .map(str::to_owned)
            .or_else(|| preset.map(|p| p.role))
            .unwrap_or_default(),
        model: model.unwrap_or(party::DEFAULT_MODEL).to_owned(),
    }
}

/// Formats a party cast summary for startup tracing logs.
#[must_use]
pub fn format_cast_log(personas: &[Persona]) -> String {
    personas
        .iter()
        .map(|p| format!("{} on {}", p.name, party::model_name(&p.model)))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Formats the pause reason shown while a speaking persona finishes their turn.
#[must_use]
pub fn format_pause_why(speaking: Option<&api::Speaking>) -> Option<String> {
    speaking.map(|s| format!("{} finishes the turn, then it waits", s.name))
}

/// Formats the pause reason when a persona turn fails mid-flight.
#[must_use]
pub fn format_speak_error_why(who_name: &str, error_msg: &str) -> String {
    format!(
        "{who_name} couldn't speak ({})",
        party::cut(&party::one_line(error_msg), 200)
    )
}

/// Formats the pause reason when the background talk loop encounters an error.
#[must_use]
pub fn format_talk_error_why(error_msg: &str) -> String {
    format!("Something went wrong: {}", party::cut(error_msg, 200))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supervisor_pick_is_parsed_from_embedded_json() {
        let cast: Vec<Persona> = party::presets().into_iter().take(2).collect();
        let (pick, end) =
            read_supervisor_pick("Sure: {\"next\": \"skeptic\", \"end\": true} done", &cast);
        assert_eq!(pick.map(|p| p.name), Some("Victor".to_owned()));
        assert!(end);
        assert_eq!(read_supervisor_pick("no json", &cast), (None, false));
        assert_eq!(
            read_supervisor_pick("{\"next\": \"nobody\"}", &cast).0,
            None
        );
    }

    #[test]
    fn preset_named_alone_inherits_role_and_name() {
        let draft = cast_from_tool("victor", None, None);
        assert_eq!(draft.name, "Victor");
        assert!(draft.role.starts_with("A skeptic"));
        let own = cast_from_tool("Ann", Some("A poet."), Some("claude-haiku-5-5"));
        assert_eq!(
            (own.role.as_str(), own.model.as_str()),
            ("A poet.", "claude-haiku-5-5")
        );
    }

    #[test]
    fn list_text_and_pause_formatting_match_contract() {
        assert_eq!(format_list_text(&[]), "No parties yet.");
        let speaking = api::Speaking {
            who: emberhut_api::ids::PersonaId::new("p1"),
            name: "Nora".to_owned(),
            text: "Half".to_owned(),
        };
        assert_eq!(
            format_pause_why(Some(&speaking)).as_deref(),
            Some("Nora finishes the turn, then it waits")
        );
        assert_eq!(
            format_speak_error_why("Nora", "Workers\ndown"),
            "Nora couldn't speak (Workers down)"
        );
    }
}

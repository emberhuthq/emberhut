//! Answers to `session/request_permission`: one of the options the agent offered, or none.
//!
//! The agent offers options of four kinds (`allow_once`, `allow_always`, `reject_once`,
//! `reject_always`). An allowing answer prefers `allow_once`, since an "always" can outlast the
//! session; a refusing one prefers `reject_once` the same way.

use serde_json::{Value, json};

/// The id of the first option that allows (once, if one does), or that rejects.
#[must_use]
pub fn pick(options: &[Value], allow: bool) -> Option<Value> {
    let kind = |o: &Value| {
        o.get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let (once, any) = if allow {
        ("allow_once", "allow")
    } else {
        ("reject_once", "reject")
    };
    options
        .iter()
        .find(|o| kind(o) == once)
        .or_else(|| options.iter().find(|o| kind(o).starts_with(any)))
        .and_then(|o| o.get("optionId"))
        .cloned()
}

/// The answer that picks the option `option_id`.
#[must_use]
pub fn selected(option_id: &Value) -> Value {
    json!({ "outcome": { "outcome": "selected", "optionId": option_id } })
}

/// The answer that picks none: the question was cancelled.
#[must_use]
pub fn cancelled() -> Value {
    json!({ "outcome": { "outcome": "cancelled" } })
}

/// The answer that allows (or refuses) with the options offered: the option [`pick`] finds,
/// else cancelled.
#[must_use]
pub fn answer(options: &[Value], allow: bool) -> Value {
    pick(options, allow).map_or_else(cancelled, |id| selected(&id))
}

/// The options a `session/request_permission`'s parameters offer.
#[must_use]
pub fn options_of(params: &Value) -> Vec<Value> {
    params
        .get("options")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

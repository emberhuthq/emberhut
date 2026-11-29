//! `GET /api/ember/model`: the default, the options and every room's model.

use emberhut_api::ember_model::{EmberModel, Provider};

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn reads_the_models() {
    let model: EmberModel = assert_round_trip("ember_model.json");
    assert_eq!(model.label, "Claude Opus 5.5");
    assert_eq!(model.options.len(), 3);
    let gemini = &model.options[2];
    assert_eq!(gemini.provider, Provider::Gemini);
    assert!(!gemini.available);
    assert_eq!(gemini.why.as_deref(), Some("its sign-in expired"));
    let own: Vec<&str> = model
        .rooms
        .iter()
        .filter(|room| room.own.is_some())
        .map(|room| room.name.as_str())
        .collect();
    assert_eq!(own, ["Room 2"]);
}

#[test]
fn tolerates_unknown_fields() {
    let mut body = fixture("ember_model.json");
    with_unknown_fields(&mut body);
    let model: EmberModel = from_value(body);
    assert_eq!(model.rooms.len(), 4);
}

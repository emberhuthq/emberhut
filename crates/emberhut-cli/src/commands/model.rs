//! `emberhut model`: the ember's model, the default and each room's, and changing one.

use emberhut_api::ember_model::{EmberModel, EmberModelChange, ModelChoice, ModelOption};
use serde::Serialize;

use super::{rooms, said};
use crate::args::{ModelArgs, ModelCommand};
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::{Out, Tone, columns};

/// A room's model, as `model --json` lists it.
#[derive(Debug, Serialize)]
struct RoomLine<'a> {
    id: i64,
    name: &'a str,
    model: &'a str,
    label: &'a str,
    own: bool,
}

/// `emberhut model`.
pub(crate) fn run(hut: &dyn Hut, args: &ModelArgs, out: &mut Out) -> Result<Exit, CliError> {
    let room = match &args.room {
        Some(name) => Some(rooms::find(hut, Some(name))?),
        None => None,
    };
    let view = match &args.command {
        None => hut.ember_model().map_err(said(hut))?,
        Some(ModelCommand::Set(set)) => {
            let view = hut.ember_model().map_err(said(hut))?;
            let choice = if set.model.eq_ignore_ascii_case("default") {
                if room.is_none() {
                    return Err(CliError::new(
                        Exit::Usage,
                        "`default` is for a room: give `--room`.",
                    ));
                }
                None
            } else {
                let option = pick(&view.options, &set.model)?;
                Some(ModelChoice {
                    provider: option.provider,
                    model: option.model.clone(),
                    account: set.account.clone(),
                })
            };
            let change = EmberModelChange {
                room: room.as_ref().map(|(id, _)| *id),
                choice,
            };
            hut.set_ember_model(&change).map_err(said(hut))?
        }
    };
    show(&view, room.as_ref().map(|(id, _)| id.get()), out)
}

/// The option `wanted` means: `claude` or `gemini` (its first), a model's id, or a word of a
/// name (any case).
fn pick<'a>(options: &'a [ModelOption], wanted: &str) -> Result<&'a ModelOption, CliError> {
    let wanted = wanted.trim().to_lowercase();
    options
        .iter()
        .find(|option| option.model == wanted)
        .or_else(|| {
            options
                .iter()
                .find(|option| option.provider.as_str() == wanted)
        })
        .or_else(|| {
            options.iter().find(|option| {
                option
                    .label
                    .to_lowercase()
                    .split(' ')
                    .any(|word| word == wanted)
            })
        })
        .ok_or_else(|| {
            let names: Vec<&str> = options.iter().map(|option| option.label.as_str()).collect();
            CliError::new(Exit::NotFound, format!("No model is called {wanted}."))
                .with_fix(format!("The models: {}.", names.join(", ")))
        })
}

fn show(view: &EmberModel, only: Option<i64>, out: &mut Out) -> Result<Exit, CliError> {
    let rooms: Vec<_> = view
        .rooms
        .iter()
        .filter(|room| only.is_none_or(|id| room.room.get() == id))
        .collect();
    if out.json() {
        let lines: Vec<RoomLine<'_>> = rooms
            .iter()
            .map(|room| RoomLine {
                id: room.room.get(),
                name: &room.name,
                model: &room.current.model,
                label: &room.label,
                own: room.own.is_some(),
            })
            .collect();
        out.value(&serde_json::json!({
            "default": { "model": view.default.model, "label": view.label },
            "rooms": lines,
            "options": view.options,
        }))?;
        return Ok(Exit::Ok);
    }
    if only.is_none() {
        out.line(&format!("Default: {}", view.label))?;
    }
    let mut rows = vec![vec![
        out.paint(Tone::Dim, "ROOM"),
        out.paint(Tone::Dim, "NAME"),
        out.paint(Tone::Dim, "MODEL"),
    ]];
    rows.extend(rooms.iter().map(|room| {
        let whose = if room.own.is_some() { "" } else { " (default)" };
        vec![
            room.room.to_string(),
            room.name.clone(),
            format!("{}{whose}", room.label),
        ]
    }));
    for line in columns(&rows) {
        out.line(&line)?;
    }
    if only.is_none() {
        let down: Vec<String> = view
            .options
            .iter()
            .filter(|option| !option.available)
            .map(|option| {
                format!(
                    "{} isn't available: {}",
                    option.label,
                    option.why.as_deref().unwrap_or("not now")
                )
            })
            .collect();
        for line in down {
            out.line(&out.paint(Tone::Dim, &line))?;
        }
    }
    Ok(Exit::Ok)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::args::ModelSetArgs;
    use crate::commands::fake::FakeHut;
    use crate::output::tests::captured;

    fn args(room: Option<&str>, set: Option<&str>) -> ModelArgs {
        ModelArgs {
            room: room.map(str::to_owned),
            command: set.map(|model| {
                ModelCommand::Set(ModelSetArgs {
                    model: model.to_owned(),
                    account: None,
                })
            }),
        }
    }

    #[test]
    fn the_models_show_the_default_and_each_room_s() {
        let fake = FakeHut::signed_in();
        let (mut out, stdout, _) = captured(false);
        run(&fake, &args(None, None), &mut out).unwrap();
        let text = stdout.text();
        assert!(text.starts_with("Default: Claude Opus 5.5"), "{text}");
        assert!(text.contains("Gemini Neon"), "{text}");
        assert!(text.contains("(default)"), "{text}");
    }

    #[test]
    fn a_room_is_set_by_a_word_of_its_model_s_name_and_back_to_the_default() {
        let fake = FakeHut::signed_in();
        let room = fake.inner().model.rooms[0].clone();
        let (mut out, _, _) = captured(false);
        run(&fake, &args(Some(&room.name), Some("neon")), &mut out).unwrap();
        run(&fake, &args(Some(&room.name), Some("default")), &mut out).unwrap();
        let changes = fake.inner().model_changes.clone();
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].room, Some(room.room));
        assert_eq!(
            changes[0].choice.as_ref().map(|c| c.model.as_str()),
            Some("gemini-pro-orchestrator-neon")
        );
        assert_eq!(changes[1].choice, None);
    }

    #[test]
    fn default_needs_a_room_and_an_unknown_model_is_refused() {
        let fake = FakeHut::signed_in();
        let (mut out, _, _) = captured(false);
        assert!(run(&fake, &args(None, Some("default")), &mut out).is_err());
        assert!(run(&fake, &args(None, Some("no-such")), &mut out).is_err());
        assert_eq!(fake.inner().model_changes, []);
    }
}

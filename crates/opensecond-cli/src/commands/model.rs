//! `opensecond model`: the ember's model, the default and each room's, and changing one.

use opensecond_api::ids::RoomId;
use opensecond_api::providers::ProviderAuth;
use opensecond_api::providers::picker::{ModelSelection, PickerInstance, PickerModel, PickerPage};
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
    model: String,
    label: String,
    instance_id: String,
}

#[derive(Debug, Clone)]
struct RoomRowInfo {
    id: RoomId,
    name: String,
    selection: Option<ModelSelection>,
    label: String,
}

/// `opensecond model`.
pub(crate) fn run(hut: &dyn Hut, args: &ModelArgs, out: &mut Out) -> Result<Exit, CliError> {
    let target_room = match &args.room {
        Some(name) => Some(rooms::find(hut, Some(name))?),
        None => None,
    };
    let inspect_room = target_room.as_ref().map_or(RoomId::MAIN, |(id, _)| *id);

    if let Some(ModelCommand::Set(set)) = &args.command {
        if set.model.eq_ignore_ascii_case("default") {
            let Some((room_id, _)) = target_room else {
                return Err(CliError::new(
                    Exit::Usage,
                    "`default` is for a room: give `--room`.",
                ));
            };
            let prefs = hut.provider_preferences().map_err(said(hut))?;
            let Some(default_sel) = prefs.default_chat else {
                return Err(CliError::new(
                    Exit::NotFound,
                    "No default chat model is configured yet.",
                ));
            };
            let change = opensecond_api::providers::picker::PickerChange {
                selection: Some(default_sel),
                ..Default::default()
            };
            hut.change_picker(room_id, &change).map_err(said(hut))?;
        } else {
            let picker = hut.picker(inspect_room).map_err(said(hut))?;
            let selection = pick_from_picker(&picker, &set.model, set.account.as_deref())?;
            if let Some((room_id, _)) = target_room {
                let change = opensecond_api::providers::picker::PickerChange {
                    selection: Some(selection),
                    ..Default::default()
                };
                hut.change_picker(room_id, &change).map_err(said(hut))?;
            } else {
                let mut prefs = hut.provider_preferences().map_err(said(hut))?;
                prefs.default_chat = Some(selection);
                hut.save_provider_preferences(&prefs).map_err(said(hut))?;
            }
        }
    }

    let state = hut.state(RoomId::MAIN).map_err(said(hut))?;
    let prefs = hut.provider_preferences().map_err(said(hut))?;
    let base_picker = hut.picker(inspect_room).map_err(said(hut))?;

    let mut rows = Vec::new();
    for room in &state.rooms {
        if let Some((only, _)) = target_room
            && room.id != only
        {
            continue;
        }
        let page = hut.picker(room.id).map_err(said(hut))?;
        let sel = page
            .selection
            .clone()
            .or_else(|| prefs.default_chat.clone());
        let label = sel
            .as_ref()
            .map_or_else(|| "-".to_owned(), |s| label_for(&page.instances, s));
        rows.push(RoomRowInfo {
            id: room.id,
            name: room.name.clone(),
            selection: sel,
            label,
        });
    }

    let default_label = prefs
        .default_chat
        .as_ref()
        .map_or_else(|| "-".to_owned(), |s| label_for(&base_picker.instances, s));
    let default_model = prefs
        .default_chat
        .as_ref()
        .map_or_else(String::new, |s| s.model.clone());

    show(
        target_room.as_ref().map(|(id, _)| id.get()),
        &default_model,
        &default_label,
        &rows,
        &base_picker,
        out,
    )
}

fn pick_from_picker(
    picker: &PickerPage,
    wanted: &str,
    account: Option<&str>,
) -> Result<ModelSelection, CliError> {
    let wanted_lc = wanted.trim().to_lowercase();
    let candidates: Vec<&PickerInstance> = picker
        .instances
        .iter()
        .filter(|inst| account.is_none_or(|acc| inst.id == acc))
        .collect();
    if let Some(acc) = account
        && candidates.is_empty()
    {
        return Err(CliError::new(
            Exit::NotFound,
            format!("No provider instance is called {acc}."),
        ));
    }
    let find_in = |pred: &dyn Fn(&PickerInstance, &PickerModel) -> bool| {
        candidates.iter().find_map(|inst| {
            inst.models
                .iter()
                .find(|m| pred(inst, m))
                .map(|m| ModelSelection {
                    instance_id: inst.id.clone(),
                    model: m.id.clone(),
                    options: Vec::new(),
                    mode: None,
                })
        })
    };

    if let Some(found) = find_in(&|_, m| m.id.eq_ignore_ascii_case(&wanted_lc))
        .or_else(|| find_in(&|inst, m| inst.driver.as_str() == wanted_lc && m.is_default))
        .or_else(|| find_in(&|inst, _| inst.driver.as_str() == wanted_lc))
        .or_else(|| {
            find_in(&|_, m| {
                m.name
                    .to_lowercase()
                    .split(|c: char| !c.is_alphanumeric())
                    .any(|word| word == wanted_lc)
            })
        })
    {
        return Ok(found);
    }

    let names: Vec<&str> = candidates
        .iter()
        .flat_map(|i| i.models.iter().map(|m| m.name.as_str()))
        .collect();
    Err(
        CliError::new(Exit::NotFound, format!("No model is called {wanted}."))
            .with_fix(format!("Available models: {}.", names.join(", "))),
    )
}

fn label_for(instances: &[PickerInstance], sel: &ModelSelection) -> String {
    instances
        .iter()
        .find(|i| i.id == sel.instance_id)
        .and_then(|i| i.models.iter().find(|m| m.id == sel.model))
        .map_or_else(|| sel.model.clone(), |m| m.name.clone())
}

fn show(
    only: Option<i64>,
    default_model: &str,
    default_label: &str,
    rooms: &[RoomRowInfo],
    picker: &PickerPage,
    out: &mut Out,
) -> Result<Exit, CliError> {
    if out.json() {
        let lines: Vec<RoomLine<'_>> = rooms
            .iter()
            .map(|room| RoomLine {
                id: room.id.get(),
                name: &room.name,
                model: room
                    .selection
                    .as_ref()
                    .map_or_else(String::new, |s| s.model.clone()),
                label: room.label.clone(),
                instance_id: room
                    .selection
                    .as_ref()
                    .map_or_else(String::new, |s| s.instance_id.clone()),
            })
            .collect();
        out.value(&serde_json::json!({
            "default": { "model": default_model, "label": default_label },
            "rooms": lines,
            "instances": picker.instances,
        }))?;
        return Ok(Exit::Ok);
    }
    if only.is_none() {
        out.line(&format!("Default: {default_label}"))?;
    }
    let mut rows = vec![vec![
        out.paint(Tone::Dim, "ROOM"),
        out.paint(Tone::Dim, "NAME"),
        out.paint(Tone::Dim, "MODEL"),
    ]];
    rows.extend(
        rooms
            .iter()
            .map(|room| vec![room.id.to_string(), room.name.clone(), room.label.clone()]),
    );
    for line in columns(&rows) {
        out.line(&line)?;
    }
    if only.is_none() {
        for inst in picker
            .instances
            .iter()
            .filter(|i| !i.available || i.auth == ProviderAuth::Unauthenticated)
        {
            out.line(&out.paint(
                Tone::Dim,
                &format!(
                    "{} isn't available: {}",
                    inst.label,
                    inst.why.as_deref().unwrap_or("not now")
                ),
            ))?;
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
    }

    #[test]
    fn a_room_is_set_by_a_word_of_its_model_s_name_and_back_to_the_default() {
        let fake = FakeHut::signed_in();
        let room = fake.inner().state.rooms[0].clone();
        let (mut out, _, _) = captured(false);
        run(&fake, &args(Some(&room.name), Some("neon")), &mut out).unwrap();
        run(&fake, &args(Some(&room.name), Some("default")), &mut out).unwrap();
        let changes = fake.inner().picker_changes.clone();
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].0, room.id);
        assert_eq!(
            changes[0].1.selection.as_ref().map(|s| s.model.as_str()),
            Some("gemini-pro-orchestrator-neon")
        );
        assert_eq!(
            changes[1].1.selection.as_ref().map(|s| s.model.as_str()),
            Some("claude-opus-5-5")
        );
    }

    #[test]
    fn default_needs_a_room_and_an_unknown_model_is_refused() {
        let fake = FakeHut::signed_in();
        let (mut out, _, _) = captured(false);
        assert!(run(&fake, &args(None, Some("default")), &mut out).is_err());
        assert!(run(&fake, &args(None, Some("no-such")), &mut out).is_err());
        assert_eq!(fake.inner().picker_changes, []);
        assert_eq!(fake.inner().pref_changes, []);
    }
}

//! `opensecond rooms`: every room, with what waits in it.

use opensecond_api::ids::RoomId;
use opensecond_api::rooms::RoomRow;
use serde::Serialize;

use super::said;
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::{Out, Tone, columns};

/// A room, as `rooms --json` lists it.
#[derive(Debug, Serialize)]
pub(crate) struct RoomLine<'a> {
    id: i64,
    name: &'a str,
    unread: u32,
    needs: u32,
    busy: bool,
    doing: Option<&'a str>,
    ask: Option<&'a str>,
    model: Option<String>,
}

/// `opensecond rooms`.
pub(crate) fn run(hut: &dyn Hut, out: &mut Out) -> Result<Exit, CliError> {
    let state = hut.state(RoomId::MAIN).map_err(said(hut))?;
    let prefs = hut.provider_preferences().ok();
    let model_of = |room: RoomId| -> Option<String> {
        let page = hut.picker(room).ok();
        let sel = page
            .as_ref()
            .and_then(|p| p.selection.as_ref())
            .or_else(|| prefs.as_ref().and_then(|p| p.default_chat.as_ref()))?;
        let name = page
            .as_ref()
            .and_then(|p| {
                p.instances
                    .iter()
                    .find(|i| i.id == sel.instance_id)
                    .and_then(|i| i.models.iter().find(|m| m.id == sel.model))
            })
            .map_or_else(|| sel.model.clone(), |m| m.name.clone());
        let suffix = if page.as_ref().is_some_and(|p| p.selection.is_some()) {
            ""
        } else {
            " (default)"
        };
        Some(format!("{name}{suffix}"))
    };
    if out.json() {
        let rooms: Vec<RoomLine<'_>> = state
            .rooms
            .iter()
            .map(|room| RoomLine {
                id: room.id.get(),
                name: &room.name,
                unread: room.unread,
                needs: room.needs,
                busy: room.busy,
                doing: room.doing.as_deref(),
                ask: room.ask.as_deref(),
                model: model_of(room.id),
            })
            .collect();
        out.value(&rooms)?;
        return Ok(Exit::Ok);
    }
    let mut rows = vec![vec![
        out.paint(Tone::Dim, "ROOM"),
        out.paint(Tone::Dim, "NAME"),
        out.paint(Tone::Dim, "MODEL"),
        out.paint(Tone::Dim, "WAITING"),
    ]];
    rows.extend(state.rooms.iter().map(|room| {
        vec![
            room.id.to_string(),
            room.name.clone(),
            model_of(room.id).unwrap_or_default(),
            waiting(room),
        ]
    }));
    for line in columns(&rows) {
        out.line(&line)?;
    }
    Ok(Exit::Ok)
}

/// What waits in a room, in words.
fn waiting(room: &RoomRow) -> String {
    let mut parts = Vec::new();
    if room.needs > 0 {
        parts.push(format!("{} for you", room.needs));
    }
    if room.unread > 0 {
        parts.push(format!("{} unread", room.unread));
    }
    if room.busy {
        parts.push(room.doing.clone().unwrap_or_else(|| "working".to_owned()));
    }
    parts.join(" · ")
}

/// The room `name` means: its number, or its name (any case); Main when none is given.
pub(crate) fn find(hut: &dyn Hut, name: Option<&str>) -> Result<(RoomId, String), CliError> {
    let Some(name) = name.map(str::trim).filter(|name| !name.is_empty()) else {
        return Ok((RoomId::MAIN, "Main".to_owned()));
    };
    let state = hut.state(RoomId::MAIN).map_err(said(hut))?;
    let by_number = name.parse::<i64>().ok();
    state
        .rooms
        .iter()
        .find(|room| Some(room.id.get()) == by_number || room.name.eq_ignore_ascii_case(name))
        .map(|room| (room.id, room.name.clone()))
        .ok_or_else(|| {
            CliError::new(Exit::NotFound, format!("No room is called {name}."))
                .with_fix("`opensecond rooms` lists them.")
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fake::FakeHut;
    use crate::output::tests::captured;

    #[test]
    fn rooms_list_each_room() {
        let fake = FakeHut::signed_in();
        let (mut out, stdout, _) = captured(false);
        run(&fake, &mut out).unwrap();
        let rooms = fake.inner().state.rooms.clone();
        let text = stdout.text();
        assert_eq!(text.lines().count(), rooms.len() + 1);
        for room in rooms {
            assert!(text.contains(&room.name), "{text}");
        }
    }

    #[test]
    fn a_room_is_found_by_name_or_number() {
        let fake = FakeHut::signed_in();
        let room = fake.inner().state.rooms[1].clone();
        assert_eq!(
            find(&fake, Some(&room.name.to_uppercase())).unwrap().0,
            room.id
        );
        assert_eq!(find(&fake, Some(&room.id.to_string())).unwrap().0, room.id);
        assert_eq!(find(&fake, None).unwrap().0, RoomId::MAIN);
        assert_eq!(
            find(&fake, Some("nowhere")).unwrap_err().exit(),
            Exit::NotFound
        );
    }
}

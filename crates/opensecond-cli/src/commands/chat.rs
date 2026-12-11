//! `opensecond chat`: a line-by-line chat with a room. Each line is sent as you press Enter and
//! its answer streams back; your lines are kept in a history between runs (on a terminal).
//! `/room NAME` moves to another room, `/rooms` lists them, `/quit` (or Ctrl-D) ends it.

use std::io::BufRead as _;
use std::sync::Arc;
use std::time::Duration;

use opensecond_api::ids::RoomId;
use rustyline::DefaultEditor;
use rustyline::error::ReadlineError;
use serde_json::json;

use super::{ask, rooms};
use crate::args::{ChatArgs, Global};
use crate::config;
use crate::connect::Connector;
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::Out;

/// The most lines the history keeps.
const HISTORY: usize = 1_000;

/// What a typed line asks for.
#[derive(Debug, PartialEq, Eq)]
enum Line {
    /// Nothing (an empty line).
    Nothing,
    /// Say it in the room.
    Say(String),
    /// Move to this room.
    Room(String),
    /// List the rooms.
    Rooms,
    /// The commands.
    Help,
    /// End the chat.
    Quit,
    /// A command this chat doesn't have.
    Unknown(String),
}

impl Line {
    fn read(line: &str) -> Self {
        let line = line.trim();
        let Some(command) = line.strip_prefix('/') else {
            return if line.is_empty() {
                Self::Nothing
            } else {
                Self::Say(line.to_owned())
            };
        };
        let (name, rest) = command.split_once(' ').unwrap_or((command, ""));
        match name {
            "quit" | "exit" | "q" => Self::Quit,
            "rooms" => Self::Rooms,
            "room" if !rest.trim().is_empty() => Self::Room(rest.trim().to_owned()),
            "help" | "?" => Self::Help,
            // `//text` sends `/text`.
            _ if command.starts_with('/') => Self::Say(command.to_owned()),
            _ => Self::Unknown(name.to_owned()),
        }
    }
}

/// Where the typed lines come from.
enum Lines {
    /// A terminal, with editing and the history.
    Editor(Box<DefaultEditor>),
    /// A pipe: one message a line.
    Piped(std::io::StdinLock<'static>),
}

impl Lines {
    /// The next line; `None` at the end.
    fn next(&mut self, prompt: &str) -> Result<Option<String>, CliError> {
        match self {
            Self::Editor(editor) => match editor.readline(prompt) {
                Ok(line) => {
                    if !line.trim().is_empty() {
                        // A line that can't go in the history is still sent.
                        editor.add_history_entry(line.as_str()).unwrap_or_default();
                    }
                    Ok(Some(line))
                }
                Err(ReadlineError::Eof) => Ok(None),
                // Ctrl-C clears the line, as shells do; Ctrl-D ends.
                Err(ReadlineError::Interrupted) => Ok(Some(String::new())),
                Err(error) => Err(CliError::failed(format!("couldn't read the line: {error}"))),
            },
            Self::Piped(stdin) => {
                let mut line = String::new();
                let read = stdin
                    .read_line(&mut line)
                    .map_err(|error| CliError::failed(format!("couldn't read stdin: {error}")))?;
                Ok((read > 0).then_some(line))
            }
        }
    }
}

/// `opensecond chat`.
pub(crate) fn run(
    connector: &Connector,
    global: &Global,
    args: &ChatArgs,
    out: &mut Out,
    terminal: bool,
) -> Result<Exit, CliError> {
    let hut: Arc<dyn Hut> = connector.signed_in(global)?.into();
    let (mut room, mut name) = rooms::find(&*hut, args.room.as_deref())?;
    let history = connector.dirs().history_file();
    let mut lines = if terminal {
        let mut editor = DefaultEditor::with_config(
            rustyline::Config::builder()
                .max_history_size(HISTORY)
                .map_err(|error| CliError::failed(error.to_string()))?
                .auto_add_history(false)
                .build(),
        )
        .map_err(|error| CliError::failed(format!("couldn't start line editing: {error}")))?;
        // No history yet is fine.
        editor.load_history(&history).unwrap_or_default();
        out.note(&format!(
            "Chatting in {name}. /room NAME moves, /rooms lists them, /quit or Ctrl-D ends."
        ));
        Lines::Editor(Box::new(editor))
    } else {
        Lines::Piped(std::io::stdin().lock())
    };
    let wait = Duration::from_secs(args.wait);
    let ended = talk(&hut, &mut room, &mut name, &mut lines, wait, out);
    if let Lines::Editor(editor) = &mut lines {
        connector.dirs().make()?;
        if editor.save_history(&history).is_ok() {
            config::owner_only(&history, 0o600)?;
        }
    }
    ended
}

/// The chat's loop: read a line, act on it, until the end.
fn talk(
    hut: &Arc<dyn Hut>,
    room: &mut RoomId,
    name: &mut String,
    lines: &mut Lines,
    wait: Duration,
    out: &mut Out,
) -> Result<Exit, CliError> {
    loop {
        let prompt = format!("{name}> ");
        let Some(line) = lines.next(&prompt)? else {
            return Ok(Exit::Ok);
        };
        match Line::read(&line) {
            Line::Nothing => {}
            Line::Quit => return Ok(Exit::Ok),
            Line::Help => {
                out.note("/room NAME  move to a room\n/rooms      list the rooms\n/quit       end");
            }
            Line::Rooms => {
                rooms::run(&**hut, out)?;
            }
            Line::Room(wanted) => match rooms::find(&**hut, Some(&wanted)) {
                Ok((id, found)) => {
                    *room = id;
                    *name = found;
                    out.note(&format!("Now in {name}."));
                }
                Err(error) => out.error(&error),
            },
            Line::Unknown(command) => out.note(&format!("No /{command} here: /help lists them.")),
            Line::Say(text) => match ask::converse(hut, *room, &text, Some(wait), out) {
                Ok(answer) if out.json() => out.value(&json!({
                    "room": room.get(),
                    "message": answer.message,
                    "answer": answer.text,
                }))?,
                Ok(_) => out.line("")?,
                // A failed turn is said, and the chat goes on.
                Err(error) if error.exit() != Exit::SignIn => out.error(&error),
                Err(error) => return Err(error),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_read_as_messages_or_commands() {
        assert_eq!(Line::read("  "), Line::Nothing);
        assert_eq!(Line::read("hello"), Line::Say("hello".to_owned()));
        assert_eq!(Line::read("/room Work"), Line::Room("Work".to_owned()));
        assert_eq!(Line::read("/quit"), Line::Quit);
        assert_eq!(Line::read("/rooms"), Line::Rooms);
        assert_eq!(
            Line::read("//etc/hosts?"),
            Line::Say("/etc/hosts?".to_owned())
        );
        assert_eq!(Line::read("/nope"), Line::Unknown("nope".to_owned()));
    }
}

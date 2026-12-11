---
description: Rooms are your ember's separate conversations. Main, project rooms, handing work between rooms, and the off-the-record Dark room.
---

# Rooms

A room is one conversation with your ember, with its own history and its own running session.
Every hut has **Main**, and for most people today Main is the only room. Rooms are early: this
page says what works now, and more is coming soon.

## Main

Main is where you talk to your ember day to day, and where it tells you what it noticed: new
messages, a task that needs you, a check-in coming due. **Say hello** at the end of the first-run
setup opens it. Main can't be paused or archived.

## How a room works

- **One session per room.** Each room has its own Claude Code session, kept between turns, so a
  room picks up where it left off, even after the hut restarts. A room's idle session closes
  after 30 minutes and resumes the same conversation on its next message. Main's stays open.
- **Its own state.** Each room has its own chat, its own unread mark and its own "working" line.
  Stopping a turn stops that room's turn only.
- **Its own appointments.** A check-in or a watch your ember sets in a room comes back to that
  room.

## Rooms in the sidebar

When you have rooms besides Main, the desktop app's sidebar shows a **Rooms** section. Hover a row
to see its name and shortcut: ⌘0 opens Main and ⌘1 to ⌘9 the listed rooms on a Mac (Ctrl+0 to
Ctrl+9 elsewhere).

A room that belongs to a project has a right-click menu:

- **Pause until** a day, from tomorrow on. It folds under **Paused** and comes back by itself on
  that day.
- **Resume** a paused room.
- **Archive** it, which takes it out of the switcher. Archived rooms are listed under
  **Settings › Privacy › Archived rooms**. Right-click one there to bring it back.

## Where rooms come from

You can't make a new room from the apps yet. Today a new room comes from setting up an agent
for someone else to talk to, an early preview set up through the hut's API. Each agent gets a
room of its own, kept out of your switcher, with its own set of tools.

A room can belong to a project. That's the room with the right-click menu above, and the one your
ember hands a project's work to by name.

## Between rooms

Your ember can hand something to another room with its `room_send` tool. It lands there as a
note and wakes that room's session, which carries it on. Its `rooms` tool reads what was said in
every room since a time, for a brief that covers them all. When a message names
a task's key, your ember also sees what the other rooms said about that task in the last two
days.

## The Dark room

The Dark room is a plain chat with a model, off the record: your ember never sees it, and it isn't
part of what your ember remembers. It's kept in its own file beside the hut's database and left
out of backups.

The desktop and mobile apps don't show the Dark room for now: it isn't in the sidebar, the
command palette or Settings, and an `opensecond://dark` link opens Main chat. The hut still keeps
it, and its routes under `/api/dark` answer as before. It needs a model configured on the hut
(`--dark-model-url`); `DELETE /api/dark` deletes everything said there.

## Coming later

- **Rooms for the people you live with**, each with their own room and a tool set scoped to them.
  The hut's routes for them exist, but they answer "not available yet".
- **Making and naming rooms** from the apps.

## See also

- [Getting started](getting-started.md)
- [Tasks and plans](tasks.md)
- [Memory](memory.md)
- [ADR 0014: a CLI session per room](adr/0014-agent-runtime-and-wake-rule.md)
- [ADR 0027: agents and approvals](adr/0027-agents-and-approvals.md)
- [ADR 0022: side apps](adr/0022-side-apps.md)
- [api.md: the state and rooms](api.md#the-state)

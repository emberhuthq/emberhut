# 0035. Task plans: a task's steps, ticked by its agent as it goes

- Status: Proposed
- Date: 2026-11-28
- Builds on: [ADR 0015](0015-tasks-projects-and-plan.md) (tasks, their history and runs, one
  transaction per change), [ADR 0017](0017-runners-machines-and-accounts.md) (runner sessions)
  and [ADR 0018](0018-workers-ultra-and-guard-rails.md) (workers and ultra runs)

## Context

A task worked on by an agent (a worker, a runner session the assistant started, the assistant
itself) shows a status, a live state and its history, but not where the work is: which part is
done, which part runs now, what is stuck. Agents made up for it with progress pages of their own
(HTML files kept beside the work and attached to the task), which every agent wrote differently,
which went stale when the agent forgot them, and which the apps can only open, not read.

The apps need the same thing on every task, in a shape they can draw: the task list at a glance
(done of total, the step now, what blocks it, the estimate, when it last changed), the task's page
step by step.

## Decision

### The model

- **A plan is an ordered list of steps**, each with a title (one short line), a state (`todo`,
  `doing`, `done`, `blocked`, `skipped`), an optional note (what it came to, or what blocks it), an
  optional link (what it produced) and its times (started, finished, created, updated).
- **Steps nest one level.** A top-level step may have sub-steps; a sub-step has none. One level is
  enough to break a large step into its parts, keeps the list readable on a phone, and keeps the
  rules simple: a top-level step with sub-steps counts as its sub-steps in the summary, and there
  is no rolling state up through levels. Deeper structure is subtasks, which tasks already have.
- **Ids are stable.** A step's id is unique within its task and never given to another of its
  steps (the task keeps the last id it gave out), so an agent can name a step by id across turns.
- **The summary is a rule, not stored**: done and total (skipped steps in neither), the current
  step (the first `doing`, else the first `blocked`, else the first `todo`), the blocker (the first
  blocked step's note, else its title). The plan's estimate is the task's existing `eta`.
- **Writing the whole plan again keeps the ticks.** `plan_set` replaces the plan, but a step whose
  title matches one already there (spaces and case aside) keeps its id, state, note and times, so
  an agent can re-state its plan as the work changes shape without losing what was done.
- **States date the steps**: `doing` sets the start (the first time), `done` and `skipped` set the
  finish, reopening clears the finish.

The rules are pure, in `opensecond-core` (`task::plan`), and unit-tested there.

### Storage: a row per step

The steps are rows of their own (`plan_steps`: the task, the step's id, its parent's id, its
position, title, state, note, link and times; going with their task) rather than one JSON value on
the task. Rows let the state read the plans of every listed task in one query and let a change be
checked against the schema; a step's times and state are columns the apps' summary is computed
from, not text to parse. A change rewrites the task's rows in the same transaction as its history
line, which at a hundred steps at most costs nothing. The task gets three nullable columns: when
the plan last changed, the last step id given out, and when a turn last ended with no plan.
Existing tasks need nothing: no rows is an empty plan ("No plan yet"), and nothing is made up for
them.

### History, and how the apps learn of a change

Every change writes one line of the task's history, so its history reads as the work went:
`Plan set: 7 steps`, `Started: Run the tests`, `Ticked: Build the Mac app`,
`Blocked: Sign the build — needs the certificate`, `Skipped: …`, `Added step: …`. One call is one
line (a whole plan written is one line, not one per step), so the history stays readable.

The history line changes the task's `updated` and its last line, and the plan at a glance is on
every task the state lists, so the state's fingerprint (its `ETag`) changes: the apps' state poll,
kicked at the end of every turn by the live stream, sees the change, and an open task page fetches
the page again when its task's `updated` changes. No new channel was needed.

### Turns with no plan

When a turn of work on a task ends (a worker's session, a runner session's turn) and its plan is
still empty, the task records when, and the first such turn in a row writes `A turn ended with no
plan`. Writing a plan clears it. This makes a missing plan visible without nagging on every turn.

### Who writes a plan

The tools are `plan_set`, `plan_step` and `plan_read`. A worker writes its own task's plan; a
runner session writes the plan of the task it is linked to. Runner sessions share one token,
so each names itself with a request header (`x-opensecond-session`), which the server lists in the
runners' shared MCP configuration with the variable the runner sets per session; a session the
server does not know, or a value left unexpanded, is as no header (see how runner sessions reach
the tools, below). A session the assistant starts
for a task is linked to the task from its meta, and its turns are the task's runs, so the task
shows running while it works. The assistant's own sessions may write any task's plan.

### How runner sessions reach the tools

A runner gives each session's agent CLI the MCP servers `GET /api/runner/mcp` lists. That list
was only the operator's `--runner-mcp` file, so a runner session had no tools of the server's
unless the operator listed the room endpoint with a room token by hand, and a room token is made
at a room's session start and lost at a restart, so a file can't hold one for long. With the
flag on, the list now always carries the server's own entry (named `opensecond`, as the server
names itself to MCP clients):

- **Its own endpoint, `POST /mcp/runner`, and a token kind of its own.** The runner sessions'
  token is one random token per server, made the first time the list hands it out and checked by
  its hash. A server with a secrets directory keeps it there, readable by its owner only, and reads
  it back after a restart; without one it lives in memory. Only the list hands it out,
  and only a runner's token reaches the list. One path per kind of token is how the server
  already tells callers apart (rooms on `/mcp/opensecond`, workers on `/mcp/worker`): each route
  reads one token store and picks its tools from it alone, so a room token on the runner path, or
  this token on the room path, is an unknown caller, and the room endpoint's checks (whose agent,
  a family member's room) stay as they are.
- **A short list of tools**: `task` (one task in full, read only), `plan_set`, `plan_step` and
  `plan_read`, and the task's own `task_note`, `task_ask` and `task_done`, so a session can say
  what it found, put its one decision in front of the owner and finish its task instead of
  ending with all of that only in its transcript. `task_ask` goes through the ask guard first, as
  a worker's does. Nothing that sends a message, drives a browser, reads threads or reaches past
  tasks: the token is shared by every session on every runner.
- **A linked session writes only its tasks.** The entry sends the session header with
  `OPENSECOND_SESSION`, which the runner sets to each session's id in its agent's environment. A
  call whose header names a session linked to tasks writes only those tasks (plans, notes, asks,
  done; the task may be left out when it is one), as with a room token.
  A call with no header, a value left unexpanded, or a session the server doesn't know (or
  linked to no task) has the room token's rule: it reads and writes the task it names, and one
  that leaves the task out is refused with a message saying to name it and that the session
  header names no session. Holding writes back until the header is there would leave the
  sessions of a runner that doesn't set the variable yet with no plans at all; the token reaches
  tasks and nothing else either way.
- **Who and where.** The history line of a change names the assistant, as for a runner session
  calling with a room token: a runner session works for the assistant. The calls act in Main,
  as every runner session is Main's.
- **The URL** is the one the server gives its own agent sessions: its listen address
  (`127.0.0.1` for one listening on every address) and the path. Where the runners reach the server
  at another address, the operator lists the entry in the file instead: a file entry for one of the
  server's endpoints (by its URL's path) or named `opensecond` is kept as written, gets the session
  header, and, pointing at `/mcp/runner` without an `Authorization`, gets the token.
- **After a restart** the kept token is read back, so a turn opened before the restart, and every
  turn opened before its runner next fetches the list, keeps reaching its plan. (Before it was
  kept, a restart made a new one and the old one was an unknown caller, 401, until the next
  fetch.) Runners fetch the list when they start and every ten minutes after, and give each new
  turn the list they last had; a runner that can't reach the list keeps the one it had. Deleting
  the kept file and restarting makes a new token, which reaches the sessions from the next fetch.

With the flag off the list is the file's alone, no token is made, and every call to
`/mcp/runner` is an unknown caller.

### A session's runs, and an end that was missed

A session is linked to its task when a turn of it is sent or starts (or the server first sees
it), not on every event. A run stays open until the session's turn ends, so an end the server
never heard (it was down, the session was deleted) would keep the task running for good. The
tasks' tick (every five minutes, and at start-up) closes such a run as `lost`, judged by what the
server already keeps of each session, the record the runners' events (and the coding-thread
app's listing) leave, with no new call to the runners: a record that says the session is not
working, or no record any more, ten minutes after it was last heard of; a record that still says
it works, after twelve hours with no event from it (a working session reports every few seconds,
and the record cannot be checked against anything fresher). A turn's end that comes late finds
its run closed already, and leaves it as it is.

### Every run is listed, and only live runs count

A run that is open in the database is not always work going on: a worker that ended while the
server was down, or a run brought in by an import of another installation's archive (its worker
ran there), stays open with nothing behind it, and its task showed running for good, with no
way to see who had worked on it. So a task's page lists every run with what the apps need to
show it, and only a run with a process behind it counts:

- **Each run on a task's page** (`GET /api/tasks/{id}`, newest first) says `account` (the
  account it ran on, by name, when known: a runner session's from the server's record of the
  session, a worker's while it runs), `live` (a process is behind it now: a runner session whose
  record says it is queued or running, or says a status the server doesn't know, as the sweep
  reads it; a worker that runs in this server), `session` (the session whose transcript shows
  it, at `GET /api/runner/sessions/{session}/transcript`: the runner session, `r-...`, or the
  task's worker session, `w-<task>`, whose transcript is the task's turn files in order; none
  for an imported worker's run, whose turns this server never had, or a coding-thread app's
  turn) and `imported`. With no transcript, what it was asked and its answer are what the apps
  show. The run at work on a task (`live.run`) carries its `session` too.
- **A run is imported** when the import's archive holds a row of a `runs` table (the table the
  runs mapping reads) with the run's id as its key and the run's thread as its `thread`: an
  import keeps a run's id, and the archive is what says where a row came from. A database
  nothing was imported into has no such rows.
- **No fake "running".** A task's live state reads only a live run as its open run, and its
  worker only while that worker runs; else it falls through to its status: `done` when done,
  `stalled` when it is open with nothing behind it (which the apps word as nobody being on it,
  with a way to start it: the person's reply on the task, `POST /api/tasks/{id}/message`, which
  resumes an assistant's task's worker with it, or tells the assistant to carry the task on).
- **Stale runs are closed** as `lost`, by one rule (the server's `tasks::stale`): a thread's run
  as before (above); a worker's run whose worker doesn't run in this server, judged by the
  workers themselves; an imported worker's run, always. The end is its last known moment, not
  when it was noticed: its session's last event (a thread's run), else its worker's last line in
  the task's history while it ran, else its task's done time, else its task's last change, else
  its start; never before it started, nor after now or the start of the task's next run. A run
  with no answer gets its worker's last line as one, so an imported run shows what it came to.
  A closed worker's run its task still names as its worker clears that, as a worker's end does.
  The tasks' tick does this on a server that keeps plans.
- **The admin command** `opensecond-server runs close-stale [--dry-run] [--sample N] [--task T]`
  runs the same rule over the whole database and prints how many runs it closed (or, with
  `--dry-run`, would close, writing nothing) by kind, and a sample: task, run, kind, start, the
  end chosen and where it came from. It opens the database as its server left it (a database
  with migrations pending is refused) and closes each run in a write transaction of its own,
  so it is safe while the server serves. From outside the server the running workers can't be
  seen, so a worker's run of this server's is closed only when its task no longer names it as
  its worker and it opened ten minutes ago or more; the others are left to the server, and the
  report says how many.

### Running, between turns, stalled

A task listed as working was shown as work going on whether a turn ran or not, and a task whose
turns had all ended read the same as one with a turn on it. So a task's live state says which of
three it is, from its runs and the status line its last turn ended with:

- **Running** (`running`, or `queued` behind another turn) only while a run of its own has a
  process behind it (above), and `live.run` says which: its machine (and `place`), its session
  (`session`, `thread`) and the session's `title` (a worker's: its task's title).
- **The stall clock** starts at the later of the task's last run's end and its last change by
  the assistant or its sessions: a line of theirs in its history (a note, a plan step, a status
  it moved) that isn't the server's bookkeeping (`session::is_bookkeeping`), or a `task_update` or
  `task_progress` call, which writes no line and is kept in the process only (after a restart
  the clock reads the history alone). Not the task's `updated`: the person's edits and the
  server's own bookkeeping move it too. With no run and no such change, the clock starts at the
  task's creation.
- **Between turns** (`between`): no run on it, and its last run (a runner session's turn or a
  worker's run) ended with a `STATUS: working` line, the stall clock having run less than the
  stall time (30 minutes by default, `--stall-after` / `OPENSECOND_STALL_AFTER`, in minutes).
  `live.since` is that turn's end, and `live.waitingOn` what the line says after `working:`,
  without a leading "waiting for" or "waiting on" (or the "on" of `working on <x>`, or a
  leading comma), markdown or a final full stop, 120 characters at most, cut between words (none
  when nothing is left): `STATUS: working: waiting for the merge queue` is "Waiting on the merge
  queue". `STATUS: blocked: <x>` is between turns the same way, with `live.blocked` and the
  blocker in `waitingOn`: a plan's blocked step is the agent's own account of one step, while
  this is what the turn ended on, and both read the same between turns. `STATUS: needs …` is the
  person's: the task is `waiting` when it has an ask for them, as before, and is not between
  turns otherwise (nothing on it works on); `STATUS: done` follows the
  task's status (done when it is, else stalled: the task was left open). The line is read with
  the runners' status-line reader (`opensecond-core`'s `runner::status_line`), from the run's
  answer. A task whose subtask (at any depth) runs, is queued or is between turns is between
  turns too, waiting on that subtask (`waitingOn` `T-14 "its title"`, `since` the subtask's):
  its work goes on there. It is stalled, and wakes the assistant, only once none does; each
  subtask wakes it for its own stall.
- **Stalled** (`stalled`): open, nothing running, nothing asked, and not between turns: its last
  turn ended working more than the stall time ago (it keeps its `waitingOn`), or ended any other
  way; `live.since` is when its stall clock started. The stall begins once the stall time has
  gone by since then with nothing run, and
  the tasks' tick (every five minutes) wakes whoever the task is for: a `stalled` event in Main
  for the owner's task, in the agent's own room for an agent's, saying the task's key and title,
  for how long nothing has run, its last turn's session (id, title and machine, or its worker) and
  the status line it ended with, and what to do (carry it on, ask the person, close it). Once per
  stall: the event's key is the task and its last ended run, so it is woken again only after
  something has run on the task and stalled once more. Only the assistant's own work wakes it:
  not the person's to do, tracked work, a finding, or a task a unit or a watch does (`runner`);
  those are still shown stalled. `live.alarm`, which the apps show red, is set 15 minutes after
  the assistant was woken for the stall (its `stalled` event), with nothing run since: never for
  a stall recorded as told at the first look, below, nor for a task that doesn't wake it.
- **After a restart**, the stalls there are at the process's first look (its first tick, at
  start-up) are recorded as told: the event is stored as already read under the same key (kind
  `stalled-told`), so a restart, or the first start with plans, doesn't wake the assistant for
  every task that stalled while the server was down or was told already. Any stall after the
  first look wakes it as usual, however long ago its clock started (a parked task back, an ask
  answered with nothing run since). Nothing is stored for this beyond the events: no migration.
- **The state's working rows** carry `between` too, their `who` saying "Waiting on <x>"
  ("Blocked: <x>" for a blocker, "Between turns" when the line says nothing more).
- **A session briefed for another task is not started.** `thread_start` with a `task_id`
  refuses a session whose title or brief's first line (its first line with words) names another
  task's key (`T-12`, read as a task search reads a key) while neither its title nor its brief
  names the `task_id`'s key anywhere: such a session's turns would be runs of the wrong task, one
  task showing running from another's session and the other stalled while its work ran. A brief
  that names other tasks for context and its own key too is started, and a subtask's session
  may name its parent's key instead of its own. `task_work` takes no brief
  (a worker's brief is its task's own description), so it has nothing to check.

With the flag off none of this applies: no `between`, no `waitingOn`, no wake, no check, and no
session `title` on `live.run`.

### Every session works for a task

With tasks shown as the work running, a session linked to no task sits in a fallback list the
apps show apart ("Sessions with no task"), out of the task list, its plan nowhere. Every piece of
work is a task, so the server gives every session one:

- **The person's own sessions.** A session opened from the app (`POST /api/runner/sessions`)
  gets a task made for it before it opens: the person's, working, titled from the first message
  (its first line with words, markdown stripped, six words and 60 characters at most, cut
  between words; with none, `Session on the <place>`; the rule is `opensecond-core`'s
  `task::session`), with `Opened from a session on the <place>` in its history. It is in Main
  with no project: every runner session is Main's, and projects don't carry runner folders yet.
  The task goes in the session's meta, and the first message the server sends (the open call's
  prompt, or with files the first turn after them) carries the same plan ask a `thread_start`
  brief does, after a blank line; the ask the server keeps of a turn stops before it, as it stops
  before the status-line ask. A session the runner refuses to open leaves its task archived,
  saying why. A session a runner reports as the person's (`meta.direct`) that the server did not
  open gets its task when its first message is queued or starts; that message went to the runner
  directly, so the server can't add the plan ask, and the task shows no plan until the session's
  agent writes one.
- **Sessions started by sessions.** A session's meta may name the session that started it
  (`parent`). One with a parent and no task of its own is linked to its parent's tasks when the
  server first sees it (its turns are runs of the first of them). The server writes the parent
  in the sessions it starts for a session: `thread_start` takes `parent`, by default the session
  calling (its session header). A session that starts another through a runner's own API sets
  `parent` to its own id in the new session's meta, which runners keep as given.
- **The assistant's sessions with no task.** `thread_start` may leave `task_id` out (with the flag
  off it stays required): the session works for its parent's task, else for a task made for it,
  the assistant's, working, titled from the session's title, with `Made for a session started
  without a task` in its history. No brief: an assistant's task with a brief would get a worker
  of its own, and the session is its work. Ultra lanes already name their task.
- **Made for a session.** A task the server makes for a session is marked so
  (`issues.made_for_session`, the session's id; nullable, nothing for existing tasks), which is
  how the server tells it from a task someone made.
- **Links win.** A session's tasks are the tasks it is linked to; its meta's task only links it
  the first time. So a session moved to another task stays there, though its meta still names
  the first.
- **Moving a session.** `POST /api/runner/sessions/r-{id}/task` (`{ task }`, and the assistant's
  `session_move`) links the session to that task alone, moves its open run there, and writes
  `Session r-… "<title>" moved here from T-n` and `… moved to T-m` on the two tasks. A task made
  for that session that is left with nothing of its own (no other session, no plan steps, no
  subtasks or files, nothing in its history but the server's own lines) is archived as
  `Merged into T-m`: the move says the session was that task's work all along. A done or archived
  task can't take a session (400); an unknown session or task is 404.
- **Old sessions are left as they are.** A session gets a task made for it, or its parent's,
  only when it was opened at or after the time the server first ran this rule with the flag on
  (a setting written once, at its first tick, which runs at start-up), by the `created` time the
  runner sends with every session; a session the runner sends no such time for counts as new
  only when the event is the first the server hears of it. Making tasks for every session a
  runner has ever reported would fill the task list with finished work nobody asked to track.
- **Renaming.** A title made from a first message is often only a first guess, and `taskSet`
  changes a task's dates, size, project, description and ultra mode, not its title. The person
  renames a task with `PATCH /api/tasks/{id}` (`{ title }`, answered with the task), through the
  same change as the assistant's `task_update`, its history saying `Renamed: <old> → <new>`; it
  is not behind the flag, as renaming any task is useful either way.

### The flag

Plans are behind a server flag (`--task-plans`, `OPENSECOND_TASK_PLANS`, off by default). With it
off, no `plan` is sent, the tools are absent, the briefs don't mention plans, and runner sessions
are neither linked to their tasks nor their turns kept as runs (a session's `tasks` stays empty, as
before plans); with it on, the display settings say so (`ui.taskPlans`, the flag's and never a
saved setting's), so the apps can show tasks as the work running. Plans written while it was on
are kept when it goes off. The flag lets the server, the desktop app and the phone app move to
plans together.

## Consequences

- Agents are asked, in every brief, to keep the plan instead of making progress pages; the
  `STATUS` line a runner session ends its replies with is asked for and read as before.
- A run the server closed as `lost` ended at the last moment the server knows of, which may be
  earlier than its process really stopped; nothing later is known of it.
- A plan is only as true as its agent keeps it; the unplanned-turn note and the plan's `updated`
  time show when it is not kept.
- Matching steps by title means renaming a step through `plan_set` makes it a new step; renaming
  through `plan_step` keeps it.
- A title made from a first message is only a first guess at what the work is; a rename or a
  move to another task corrects it, and a task left empty by a move goes.
- The person's first message in a session opened from the app carries the plan ask, so their
  own transcript shows it after what they wrote.

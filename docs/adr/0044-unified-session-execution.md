# 0044. One session primitive: a device, a workspace and a policy

- Status: Proposed
- Date: 2026-12-09
- Builds on: [ADR 0017](0017-runners-machines-and-accounts.md) (runners and their sessions),
  [ADR 0018](0018-workers-ultra-and-guard-rails.md) (workers and the gate),
  [ADR 0033](0033-the-runner-in-rust.md) (the runner and its `Engine`),
  [ADR 0035](0035-task-plans.md) (plans, runs and a session's task),
  [ADR 0036](0036-restarts-keep-turns.md) (restarts keep turns),
  [ADR 0037](0037-workers-on-the-acp-agent.md) (workers on the ACP agent) and
  [ADR 0038](0038-conversation-tree-and-hut-execution.md) (rooms, task threads and huts)
- Supersedes in part: ADR 0035, "The flag", for sessions already linked to a task (below)

## Context

An agent does work for the person in one of two engines today.

- **Workers** (ADR 0018, 0037). The server starts the agent CLI, or the ACP agent, as its own
  child process for one of the assistant's tasks (`services::workers`). The worker reaches
  `POST /mcp/worker` with its task's token, its outward commands are refused (`DENY`,
  `--disallowedTools`), and every shell command goes through `POST /ultra/gate` first. A worker
  on a hut (ADR 0038, Phase 2) runs as a runner `room` session but keeps the same gate.
- **Runner sessions** (ADR 0017, 0033). A runner on a machine runs Claude Code sessions for the
  server: the person's own (`meta.direct`), and the coding sessions the assistant opens for a
  task with `thread_start`. They run with full access in their folder, reach `POST /mcp/runner`,
  and outlive the server: a runner keeps its sessions while the server restarts, and resumes
  them after its own restart.

The two engines answer the same question ("what works on this task, where, under which rules")
in two vocabularies, and the apps stitch the answers together. That shows in four places.

1. **A task worked by a session showed no live line.** The task's live state comes from its
   runs (ADR 0035), and a runner session's turn is a run, so the task shows running. But the
   line under it (`live.doing`) was filled from the in-process worker only, which a session's
   task has none of, so it was always empty.
2. **Without `--task-plans` a linked session never ran its task.** Linking and runs were both
   behind the plans flag, so even a session `thread_start` had linked to its task (a link written
   at once, plans or not) left the task looking idle while it worked.
3. **Two engines could take one task.** Nothing in a worker's start checked whether a runner
   session already worked on the task: `task_work`, or the owner's answer resuming the task's
   worker, could start a second agent on it. Agents learned to create such tasks with
   `tracked: true` ("done elsewhere") just to keep workers off them. That flag then switched off
   the stall wake for real tracked work too, which needed its own exception
   (`ran_in_a_session`).
4. **The apps disagreed about what runs where.** The desktop's sidebar pill read `issues` and
   `sessions`; the desktop's room island and the phone's island read only the assistant's
   `issues`, so a coding session never showed in its room, and each app placed work in rooms by
   its own rule. Those rules walked a room's `parent` up to the top, and every top-level room's
   parent is Main (ADR 0038), so work under a project's room was shown in Main. The phone's task
   line also let a `watch:` or `unit:` marker (`live.runner`) win over the run actually at work.

## Decision

### One primitive

Every piece of agent work is **one session**, described by a `SessionSpec`
(`opensecond_core::execution`):

| Field | Means |
| --- | --- |
| `device` | `Server` (a child of the server) or `Hut(machine)` (a runner on that machine) |
| `workspace` | the folder it works in, when one was chosen |
| `task` | the task it works for |
| `policy` | `Guarded`, `Coding` or `Direct` |

The **policy**, not the program that hosts the session, sets the rules:

| Policy | Who | Tools | Guard rails |
| --- | --- | --- | --- |
| `Guarded` | an unattended worker for an assistant task | `POST /mcp/worker` (its task only) | outward commands refused; each shell command through `POST /ultra/gate`; an ultra lead's sub-agents too |
| `Coding` | a session the assistant opened for a task on a hut | `POST /mcp/runner` (its linked tasks only) | full access in its folder; outward steps through the task's approvals |
| `Direct` | the person's own session | `POST /mcp/runner` | the person is at the keys; its questions come to them |

`ExecutionPolicy::gated` and `ExecutionPolicy::mcp_path` say this in code, and the tests pin
it. Each endpoint keeps its own token kind, as ADR 0035 set out: a token is never accepted on
another policy's path.

### Day 0 and many devices

On a single computer (ADR 0030) the desktop app runs the hut and the runner side by side. Every
policy is available there: a `Guarded` worker runs as a child of the hut, and `Coding` and
`Direct` sessions run on the local runner. With more devices, `device` is the only thing that
changes: a room or thread pinned to a hut (ADR 0038) runs its sessions there, a `Guarded` one
still behind the gate. Nothing about the policy depends on the number of machines.

### Surviving a restart

`SessionSpec::survives_server_restart` is true for a session on a hut. A runner owns its
sessions' processes, so a server restart only interrupts the server's view of them. The
runner's events carry each session's state again, and the run stays open. A worker on the
server is a child of the server: ADR 0036 drains it, then `close_all` stops it, and the next
tick resumes the task's kept session. The conversation survives; the process does not. This is
why decommissioning the in-process spawner (below) moves workers onto the runner core rather
than the other way round.

### One task, one live session

A runner session linked to a task holds it (`worker_may_take(tracked, session_holds)`): a
worker's start (the tick, `task_work`, or an answer's resume) is refused while a linked session
hasn't failed or been stopped, with "worked by a runner session: send to that session
instead". The link is the claim. `tracked` keeps its own meaning, work done outside OpenSecond
altogether, and the task tools now say it is not for a task handed to a session.

### A session already linked keeps its turns, plans or not

A session linked to a task (by `thread_start`, or while plans were on) keeps its turns as its
task's runs without `--task-plans` too, so its task shows running while it works. Making tasks
for unlinked sessions, the plan tools and the stall clock stay behind the flag, as ADR 0035
says.

### The run at work wins over a marker

A task's live state reads its own run first (ADR 0035). `live.runner` (`watch:<id>`,
`unit:<name>`) is now sent, but only when no run of its own is live, so a marker never masks the
session or worker at work. A task run by a session gets that session's live line in
`live.doing`, as a worker's task gets the worker's.

### One projection: the state's `executions`

The state carries `executions`, one list of the work going on in every room, built on the server
by `opensecond_core::execution::unify` from the state's own `issues` and the runners' `sessions`
and `mySessions`:

- **A task** is listed while something about it is live (`task_state`): running or queued while
  a turn of its own runs (a plan all done is finished, ready for review, never running); waiting
  when the assistant's task asks the person; finished when the assistant's task's plan is all
  done or it was done less than half an hour ago. Never the backlog: not started, parked or
  stalled work is not listed. Findings are left out.
- **A session** is listed while a turn runs, is queued, or a question waits on the person.
- **A session linked to a listed task is folded into that task's entry**: its device and place,
  its live line when the task has no plan step, its policy, and running when it runs. A task and
  its session show once.
- **A subtask is folded into its listed parent**, unless it runs while its parent only waits or
  has finished.
- **Each entry has a room**, by one rule (`task_room`): the top room its task's thread sits in
  (the thread's nearest ancestor that is not a thread, `RoomTree::root_room`), else its
  project's room, else Main; a session's own room otherwise.
- Under way first, then waiting on the person, then finished; the most recently changed first.

The desktop's sidebar pill and room island and the phone's room island read this one list. An
entry carries its task (and key), its session, title, step, machine and place, its plan's done
and total, since and updated. The fields `issues`, `sessions`, `mySessions` and `agentsNow` are
unchanged. An app talking to an older server, which sends no `executions`, falls back to building
the same list from those fields with the same rules.

### Retiring the in-process spawner, step by step

The workers' CLI spawner (`services::claude::worker`, `services::acp::worker`) is the last place
the server runs agent processes of its own besides a room's own turn. It moves onto the runner
core in steps, each shippable alone:

1. **This ADR.** One vocabulary (`SessionSpec`, `ExecutionPolicy`), one claim rule, one
   projection; no change to where anything runs.
2. **The runner learns `Guarded`.** `NewSession` gains `policy`. The runner gives a `guarded`
   session the worker's MCP entry and token (in its environment, as ADR 0038's `room` sessions
   get theirs), the deny list, and the gate as a `PreToolUse` hook that calls the server. The
   hut worker (ADR 0038, Phase 2) becomes a `guarded` session instead of a `room` one.
3. **The embedded hut runs a local runner.** The desktop app already does (ADR 0030); a server
   with no runner configured starts one beside itself on loopback, paired at start-up, so every
   server has a runner on its own machine.
4. **Workers start on the local runner.** `WorkerService::start` asks the runner for a `guarded`
   session instead of spawning one. Steps are read from the runner's transcript instead of the
   turn file; `w-<task>` stays as an alias so old links open. Workers now survive a server
   restart like any session.
5. **The spawner is removed** for workers once the local runner has run them for a release
   without a regression. The room's own turn (ADR 0014) is out of scope.

Answers to a session's ask (`task_ask` from a runner session) reach that session, not a worker,
from step 4 on; until then they stay queued on the task, as they did when such tasks were marked
tracked.

## Consequences

- The person sees each piece of work once, in the room it belongs to, in the sidebar and on both
  apps' islands, whichever engine runs it.
- Agents no longer need `tracked: true` to keep a worker off a task they handed to a session.
  Tasks already marked so keep working as before.
- A server without `--task-plans` now records runs for already linked sessions. Their tasks gain
  runs where they had none; the stale-run sweep stays behind the flag, but a run whose session
  ended is not live (ADR 0035) and never shows running.
- `executions` adds one list to every state response. It is bounded by what is live (tasks at
  work, waiting or just finished, and live sessions) and costs one read of the rooms.
- Until step 4, a worker on the server still dies with it and is resumed by the next tick.

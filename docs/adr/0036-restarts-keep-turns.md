# 0036. Restarts keep the person's turns: drain on shutdown, mark and replay

- Status: Proposed
- Date: 2026-11-29
- Supersedes in part: [ADR 0002](0002-rust-server.md), "Graceful shutdown" (no new message
  taken, queued turns dropped, one grace for connections and turns)
- Builds on: [ADR 0014](0014-agent-runtime-and-wake-rule.md) (a CLI session per room)

## Context

A turn of the agent runtime runs for minutes: the CLI reads, runs tools and builds before it
answers. ADR 0002 gave connections and running turns ten seconds together on shutdown, refused
new messages with 503 and dropped the turns still queued, leaving their messages unanswered.

Worse, a service manager that stops the whole unit (systemd's default `KillMode=control-group`)
sends `SIGTERM` to the agent CLIs at the same moment as to the server. The CLI exits at once
(status 143), the turn fails with "the agent session ended before answering", and the person
sees the failure note for a message they sent seconds earlier. Redeploying the server is
routine, so this happens on every deploy that lands during a turn.

## Decision

A server restart never loses a turn of the person's.

- **A mark per message.** `messages.turn` (nullable text) says where the turn answering one of
  the person's messages stands while it is not settled: `waiting` from the moment the message
  is stored until its turn ends, `interrupted` when a shutdown cut the turn off (or the message
  came while the server was stopping), `replaying` once it is answered again, `replayed` when
  that replay ended. A turn that ends normally (answered, failed with the note, stopped by the
  owner, nothing to say) clears the mark. Marking from the start, rather than only at a cut,
  also covers a crash or a kill the server never sees.
- **Drain before the grace.** On `SIGTERM` or Ctrl-C the server keeps answering requests and
  streams while it drains: no new turn starts; a turn waiting for its room gives up its place;
  a message said meanwhile is stored without a turn (`200`, not 503); both are `interrupted`.
  The wake tick does nothing, and a configured agent's channel message waits as an event.
  The running turns finish, up to the drain's cap (`--drain-timeout`,
  `OPENSECOND_DRAIN_TIMEOUT`, 180 s by default). Then the old sequence runs: long-lived responses
  are told to end, turns are told to stop, and connections and turns get the shutdown grace.
- **A cut is not a failure.** A turn told to stop by the shutdown that ends without a word, or
  whose assistant fails while the server drains, is `interrupted`, with no note in the chat.
  The agent CLI runner reports a CLI ended by a signal (killed by `SIGTERM`, `SIGKILL`,
  `SIGINT` or `SIGHUP`, or exiting with the shell's 128 + signal code) as stopped from
  outside; such a failure waits up to three seconds for a shutdown to begin, since the service
  manager may signal the CLI a moment before the server hears of it. With no shutdown it fails
  as before.
- **Replay at start, once.** Before listening, the server answers every `waiting` or
  `interrupted` message again: one turn per room with the room's messages in order, built as
  if they had just been said (the message, the one it replies to, its files). They are marked
  `replaying` before the turn starts. A message still `replaying` at the next start (its
  replay was cut off too) gets the failure note and `replayed`, and is never sent again. A
  mark older than an hour outlived its turn some other way (a failed write as the turn ended)
  and is settled as `replayed` without an answer, so a restart never answers a message long
  since moved past. The older resend of unanswered messages leaves marked messages alone.
- **The service manager stops the server alone.** The shipped systemd unit sets
  `KillMode=mixed` (`SIGTERM` to the server only, `SIGKILL` to the rest of the group after the
  timeout) and `TimeoutStopSec=240`, above the drain, the grace and the sessions' close; the
  launch agent sets `ExitTimeOut` to the same. The CLIs run in process groups of their own, so
  a terminal's Ctrl-C does not reach them either. `deploy/README.md` documents both.

## Consequences

- A deploy during a turn delays the stop by up to the cap; the person's message is answered
  either by the running turn or right after the restart, without an error.
- Background work keeps its rules: workers and the assistant's background tasks run on until
  the server closes them after the drain, as before; routines, check-ins and events wait in
  their tables for the first tick after the restart.
- Events the server posts while draining are refused as before (`ShuttingDown`): their turns
  come from the event table again, by the wake rule.
- A message whose answer was stored a moment before a crash, with its mark not yet cleared, is
  answered twice; a turn that could do work twice is preferred to one never answered.
- `POST /api/talk` and the family rooms' talk route no longer answer 503.

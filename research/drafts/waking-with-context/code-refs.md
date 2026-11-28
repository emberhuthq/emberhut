# Code references

Every link points at commit `e9968e4`, the version that ran during the measurement, so the line numbers hold even
as main moves. `srv` = `crates/emberhut-server/src`, `core` = `crates/emberhut-core/src`, `db` = `crates/emberhut-db/src`.

[srv]: https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src
[core]: https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src

## The wake loop

| What | Where | Constant or note |
| --- | --- | --- |
| The tick | [`srv/services/wake.rs:43`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L43) | `TICK_EVERY = 30 s` |
| One tick: routines, check-ins, each room, watches | [`srv/services/wake.rs:470`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L470) | rooms scanned by id, busy rooms skipped |
| Waking one room | [`srv/services/wake.rs:580`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L580) | reads ≤ 10 events |
| **Events marked read before the turn** | [`srv/services/wake.rs:604`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L604-L608) | `Busy` and `ShuttingDown` are treated as success |
| Batch rules | [`core/wake.rs:14-24`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/wake.rs#L14-L24) | `BATCH = 90 s`, `BATCH_COUNT = 10`, `PER_WAKE = 10`, `MAX_WAKES_PER_HOUR = 20` |
| Kinds that wake at once | [`core/wake.rs:28`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/wake.rs#L28) | `URGENT_KINDS` |
| The line format | [`core/wake.rs:79`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/wake.rs#L79-L81) | `- [{kind}] {text}` |

## Triggers

| Trigger | Where | Constant or note |
| --- | --- | --- |
| Chat news window | [`core/messaging/news.rs:16`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/messaging/news.rs#L16) | `BATCH = 14 min` from the read mark |
| What makes a message "can't wait" | [`core/messaging/news.rs:93`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/messaging/news.rs#L93-L111) | marked person, an urgent-word list, a mention in a group |
| Routines | [`srv/services/routines.rs:156`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/routines.rs#L156) | key `routine:{date}:{time}` |
| Check-ins (`wake_me_at`) | [`srv/services/wake.rs:556`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L556) | `MAX_CHECKINS = 20` per room ([L40](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L40)); later ones dropped |
| Watches | [`srv/services/wake.rs:613`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L613) | reminders batch; no key |
| Rechecks of waiting tasks | [`srv/services/tasks/asks.rs:493`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/tasks/asks.rs#L493) and [`:506`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/tasks/asks.rs#L506-L560) | `RECHECK_AFTER = 12 h`; key = task + last check |
| Which room hears about a task | [`srv/services/tasks/mod.rs:396`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/tasks/mod.rs#L396-L420) | owner tasks: always the main room |
| Worker finished or needs the owner | [`srv/services/workers/mod.rs:645`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/workers/mod.rs#L645-L738) | no key |
| **Coding session finished: logged only** | [`srv/services/runners.rs:587-606`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/runners.rs#L587-L606) | "a followed session came to an end" |
| The wake text that would have been sent | [`srv/services/wake.rs:85`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L85) | reached only from [`follow_threads` (L521)](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/wake.rs#L521), which polls a different app |
| The promise in the tool's description | [`srv/mcp/tools/runners.rs:513`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/mcp/tools/runners.rs#L513) | "its end reaches you at once" |
| Room handoff | [`srv/services/rooms.rs:135`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/rooms.rs#L135-L151) | kind `room`, wakes at once, no key |
| Worker pickup rule (why a job can start twice) | [`srv/services/workers/mod.rs:773`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/workers/mod.rs#L773-L781) | an assistant task in `todo` with a brief; starting a session doesn't change either ([`runners.rs:1244`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/runners.rs#L1244)) |

## The turn

| What | Where | Note |
| --- | --- | --- |
| Posting an event as a turn | [`srv/services/talk.rs:494`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/talk.rs#L494-L539) | prompt is `Event: {text}{same-task lines}` ([L523](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/talk.rs#L523)) |
| `NO_REPLY` | [`srv/services/talk.rs:65`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/talk.rs#L65), [`:874-881`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/talk.rs#L874-L881) | exact match; only a log line |
| Re-sending after a restart (owner messages only) | [`srv/services/talk.rs:622`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/talk.rs#L622) | event turns are not re-sent |
| Turns dropped at shutdown | [`srv/services/talk.rs:800`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/talk.rs#L800) | "dropped a turn that had not started" |
| One long-lived session per room | [`srv/services/claude/mod.rs:184`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/claude/mod.rs#L184), [`:728`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/claude/mod.rs#L728-L730) | session id per room, `--resume` every spawn |
| The system prompt | [`srv/services/claude/mod.rs:781`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/claude/mod.rs#L781-L835) | rules, room names, instructions, lessons; no facts |
| Usage dropped | [`srv/services/claude/stream.rs:152`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/claude/stream.rs#L152-L178) | the result's `usage` and cost aren't kept |

## Enrichment and memory

| What | Where | Note |
| --- | --- | --- |
| Same-task lines | [`srv/services/same_task.rs:50`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/same_task.rs#L50-L115), [`core/same_task.rs:12-24`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/same_task.rs#L12-L24) | 48 h, 3 keys, 10 lines, 6,000 chars; "shown" kept in memory ([L27](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/same_task.rs#L27)) |
| The substring lookup | [`db/messages.rs:199-206`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-db/src/messages.rs#L199-L206) | `text contains key` |
| A person's card in news | [`srv/services/messaging/news.rs:305`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/messaging/news.rs#L305) | matched by chat id |
| Open loops, touched by news | [`srv/services/messaging/news.rs:495`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/messaging/news.rs#L495), [`core/plan.rs:8`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/plan.rs#L8) | ≤ 80 kept; `due` never read |
| Recall indexing | [`srv/services/recall.rs:43`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/recall.rs#L43), [`:636`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-server/src/services/recall.rs#L636) | every 60 s; a down embedder is silent |
| Chunking | [`core/memory/recall.rs:16`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/memory/recall.rs#L16) | 1,500 chars, no overlap |
| Rank fusion | [`core/memory/recall.rs:190`](https://github.com/emberhuthq/emberhut/blob/e9968e4/crates/emberhut-core/src/memory/recall.rs#L190) | RRF, k = 60; no recency or source weights |

## Runner side (read at `1097d0f`)

| What | Where |
| --- | --- |
| The runner reports a turn's end | [`runner: sessions/engine.rs`, `finish_turn`](https://github.com/emberhuthq/emberhut/blob/1097d0f/crates/emberhut-runner/src/sessions/engine.rs) |
| It keeps events in an outbox and retries until the server takes them | [`runner: report.rs`](https://github.com/emberhuthq/emberhut/blob/1097d0f/crates/emberhut-runner/src/report.rs) |

The runner does deliver the end. It's the server that doesn't turn it into a wake.

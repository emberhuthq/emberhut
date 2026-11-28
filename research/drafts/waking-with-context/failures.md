# Failure cases

Each case gives what happens, where it happens in the code, what the week showed (aggregate), and the changes that
would fix it, ranked. Code links are in `code-refs.md`; numbers are in `numbers.md` and `data/failure-evidence.csv`.

## 1. A finished coding session wakes no one

- **What happens.** The runner reports that a session ended, and keeps retrying until the server has it. The server
  updates the session, removes the "follow", and writes one log line. No event is written, so the agent that started
  the work is never told. The tool that starts a session still says its end "reaches you at once".
- **Where.** `srv/services/runners.rs:587-606`. The wake text exists (`wake.rs:85`), but only a different poller
  reaches it.
- **Evidence.** On the current server, 41 followed sessions ended and none woke the agent. The earlier server did
  wake on them, but once per finished *turn*, not once per session: 514 wakes in the week, 78% silent, and 292 were
  the same session again within 30 minutes.
- **The lesson for the piece.** Firing too often and never firing are both failures. The earlier server woke so
  often it was mostly noise; the current one is quiet because nothing gets through.
- **Fix, ranked.**
  1. Wake on a session's *end*, failure, or wait for the owner, not on every finished turn. Key it per session and
     status so it arrives once, and send it to the room that started the session.
  2. Fix the tool description until then.

## 2. A restart can lose a wake for good

- **What happens.** A wake marks its events read *before* the turn starts. If the server stops mid-turn, or the room
  is busy, the events are already read and nothing runs them again. Only the owner's own unanswered messages are
  re-sent after a restart.
- **Where.** `srv/services/wake.rs:604-608`, `srv/services/talk.rs:622` (re-send, owner messages only),
  `talk.rs:800` (turns dropped at shutdown).
- **Evidence.** The current server restarted 17 times in about 38 hours of log (it was being deployed often). Three
  turns were killed mid-answer.
  - In one, a wake for a message marked important was posted one second before a restart and never ran.
  - In another, the owner's own question was cut off and then re-sent and answered within two minutes. That's the
    contrast: the owner's message survives, an event doesn't.
- **Fix, ranked.**
  1. Mark events read when their turn *ends*.
  2. On start-up, replay unanswered event turns the way owner messages already are.
  3. Keep the queue and the hourly budget in the database, not in memory.

## 3. Rechecks loop

- **What happens.** A task that waits on the owner is rechecked every 12 hours: "check it quietly against what is
  true now; close it if it's done or moot, ask again if not". Asking again resets the clock, so an unanswered
  question comes back twice a day, indefinitely, and each recheck is a full turn on the room's whole context.
- **Where.** `srv/services/tasks/asks.rs:493, 506-560`; room choice in `tasks/mod.rs:396-420`.
- **Evidence.** This was the single largest use of tokens in the week.
  - 572 recheck items on 86 tasks; 95% of recheck wakes ended silent; 25.7% of all usage.
  - On the current server, a recheck turn averaged 391k tokens of context, about 3 tool calls and ~1.5k output tokens.
  - The 33 tasks still waiting at the end of the week were re-asked 355 times, about 11 each.
- **A side finding, routing.**
  - For the 17 hours both servers ran, 35 rechecks reached two rooms within 10 minutes: one server sent them to the
    project's room, the other to the main room.
  - After the move there are none. But now every owner task is rechecked in the main room, so a project's room never
    sees its own waiting tasks.
- **Fix, ranked.**
  1. Don't wake the model when nothing changed. The server can see for itself whether the task's history, its
     chats or its sessions moved since the last check. If not, back off (12 h, then 1 day, 3 days, a week) and
     write no event.
  2. Fold "still waiting on you" into one daily digest in the morning brief.
  3. Send a recheck to the task's project room when it has one, keyed so it reaches one room only.

## 4. A job can be picked up twice

- **What happens.** Starting a coding session on a task doesn't claim the task. If that task belongs to the
  assistant, is open, and has a brief, the server's own worker loop (every 30 s) can start a worker on the same task.
- **Where.** The pickup rule is `srv/services/workers/mod.rs:773-781`; `runners.rs:1244` starts a session without
  changing the task's status.
- **Evidence.** About 10 times in the week, a worker started within 60 seconds of a coding session on the same task,
  and was then stopped.
- **Fix.** Claim the task (status and session) in the same step that starts the session.

## 5. The context that exists isn't in front of the agent

- **What happens.**
  - The agent's prompt holds its instructions, rules and the room's conversation. Stored facts, open loops, people's
    cards and task history are reachable only through tools.
  - A news wake carries one card per chat, matched by chat, so people speaking in a group get none.
  - Task events carry the task's key and title, not its state.
- **Where.** `srv/services/claude/mod.rs:781-835` (no facts in the system prompt); `news.rs:305` (cards by chat).
- **Evidence.**
  - About 400 fact files and about 40 open loops were stored.
  - In 357 turns on the current server, the agent listed facts 3 times, searched recall 15 times and read open loops
    0 times.
  - About 55% of chats in news batches had no card.
  - The earlier server re-injected a ~4.5k-token summary of what it knew on 611 turns, after every restart or
    compaction; the current one never does.
- **Fix, ranked.**
  1. A short generated profile in the prompt (separate memory work already covers this).
  2. Enrich each event by *entity*: the task's current state, each sender's card, two or three recall hits. A few
     hundred tokens.
  3. Wake on an open loop's due date; today no one reads it.

## 6. Silence costs as much as an answer

- **What happens.** Each room keeps one long-lived agent session, resumed turn after turn, so every wake re-reads
  the conversation so far. Caching makes the re-read cheaper per token, not free, and the conversation keeps growing.
  The busiest room's session reached 719k tokens and never compacted.
- **Where.** `srv/services/claude/mod.rs:184, 728-730` (resume); compaction is left to the agent CLI.
- **Evidence.**
  - 58% of wakes ended silent, and those took 57% of token usage.
  - A silent turn cost ~101k input-equivalent tokens against ~97k for answering the owner.
- **Fix, ranked.**
  1. Triage before the expensive session: news, feeds and alerts go through rules or a small model first. 88 to 93%
     of those end silent.
  2. Bound the session: roll or compact it at a fixed size, and start the new one with the profile and the room's
     open tasks.

## 7. Nothing measures a wake

- **What happens.** The server keeps no record of a turn's trigger, tokens, cost or outcome. It drops the usage the
  agent CLI reports at the end of each turn, and there is no table linking an event, its wake and the reply. Every
  number in this pack was rebuilt from transcripts and message order.
- **Where.** `srv/services/claude/stream.rs:152-178`.
- **Fix.** A `turns` table: trigger kind, event ids, tokens, cost, outcome (`NO_REPLY` or not), and whether the turn
  changed anything. Then this pack is a query, and "silent but useful" becomes measurable.

## Smaller cases worth a line

- A check-in past the 20 soonest in a room is dropped without a word (`wake.rs:40`).
- Watch reminders and room handoffs carry no dedupe key, so a crash mid-loop or a retry delivers twice.
- The same-task lookup matches substrings (`ABC-46` also finds `ABC-4600`). Its "already shown" record lives in
  memory, so it resets on every restart.
- Rules and lessons are fixed when a session starts, so a lesson learned today isn't seen until the session restarts.
- Recall has no recency or source weighting, and a down embedder fails silently.

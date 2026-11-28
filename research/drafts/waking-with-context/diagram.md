# Diagrams

Mermaid sources, ready to paste into a piece. Each one is drawn from the code at `e9968e4`; the labels name the
constants as they are in the code.

## 1. Wake to reply

Every source writes a row to one `events` table. A tick every 30 s decides whether a room wakes. The dotted line
is the part that is only logged today.

```mermaid
flowchart TD
    A["Chats (collected every 2 min,<br/>gathered for 14 min)"] --> E[(events<br/>room · kind · text · key?)]
    I["Important message<br/>(skips the 14 min)"] --> E
    B["Task timer, every 5 min:<br/>recheck after 12 h waiting"] --> E
    C["Worker finished or needs the owner"] --> E
    D["Agent's own check-ins and watches"] --> E
    O["Routines (daily times)"] --> E
    R["Another room (room_send)"] --> E
    S["Coding session finished"] -. "logged only" .-> L[server log]
    E --> T{"Tick every 30 s<br/>per room that isn't busy"}
    T -->|"urgent kind, or oldest ≥ 90 s,<br/>or ≥ 10 waiting · ≤ 10 per wake · ≤ 20 wakes/h"| H["events marked read"]
    H --> P["Prompt: Event: - [kind] text<br/>+ same-task lines from the last 48 h"]
    P --> M["The room's long-lived agent session<br/>(resumed every turn)"]
    M -->|reply| U["Chat message + push"]
    M -->|"exactly NO_REPLY"| Q["One log line, nothing in the chat"]
```

Points the diagram carries:

- The events are marked read before the turn runs (the `H` box). That ordering is why a restart can lose a wake.
- "Urgent" kinds wake at once: check-in, watch end, thread, routine, urgent, ask, important, room. Every other kind
  batches.
- The 20-wakes-an-hour cap is shared by all rooms and kept in memory.

## 2. What the model sees on a turn

From the top of the context to the bottom. Sizes are from the measured install.

```mermaid
flowchart TB
    subgraph fixed ["Fixed when the session starts (~30k tokens)"]
        S1["Agent CLI's own system prompt · ~2k"]
        S2["Server rules + room names · ~0.3k"]
        S3["The install's instruction file · ~10k"]
        S4["Standing lessons + trial rules · ~3k"]
        S5["Tool definitions (most deferred until used) · ~12k"]
    end
    subgraph grows ["Grows every turn"]
        H1["The room's whole conversation so far<br/>~200k on average · up to 719k seen"]
    end
    subgraph turn ["This turn"]
        T1["Event lines or the owner's message"]
        T2["Same-task lines from every room, last 48 h · 0–1.5k"]
    end
    fixed --> grows --> turn
    turn -.->|"only if the agent asks, with a tool"| X["Tasks · recall search · facts · open loops · people cards"]
```

Points the diagram carries:

- Nothing below the dotted line is in front of the model at wake.
- A fresh session's first call is about 44 to 45k tokens. Everything after that is the conversation growing.
- The earlier server put a ~4.5k-token summary of what it knew back after every restart or compaction. The current
  one doesn't.

## 3. Where context lives, and how it reaches a turn

```mermaid
flowchart LR
    subgraph store [Stored]
        F[Facts<br/>markdown files]
        P[People cards<br/>facts under people/]
        L[Open loops<br/>one setting]
        K[Tasks<br/>history, asks, plans]
        Rc[Recall index<br/>chats, tasks, notes, facts]
    end
    subgraph wake [At wake]
        W1[Event text]
        W2[Same-task lines]
        W3[One card per chat in news]
    end
    K -->|key + title only| W1
    P -->|matched by chat, not sender| W3
    F -. tool .-> M[Model]
    L -. tool .-> M
    Rc -. tool .-> M
    K -. tool .-> M
    W1 --> M
    W2 --> M
    W3 --> M
```

## 4. Optional: a recheck, step by step

```mermaid
sequenceDiagram
    participant Timer as Task timer (5 min)
    participant Ev as events
    participant Tick as Wake tick (30 s)
    participant Agent as Room session
    Timer->>Ev: recheck, key = task + last check (after 12 h waiting)
    Tick->>Ev: oldest ≥ 90 s → mark read
    Tick->>Agent: Event: - [recheck] … "check it quietly; close it or ask again"
    Agent->>Agent: read the task, its sessions, its chats (≈3 tool calls)
    alt still waiting, nothing changed
        Agent->>Timer: ask again (same) → resets the 12 h clock
        Agent-->>Tick: NO_REPLY
    else done or moot
        Agent->>Timer: close the task
        Agent-->>Tick: NO_REPLY
    end
```

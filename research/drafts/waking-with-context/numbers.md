# Numbers

One install, 22 to 28 November 2026. **Scope:** "both" means the earlier server and the current one together (the
install moved between them mid-week, and they overlapped for about 17 hours); "current" means the current server
alone, from its first turn to the end of the week (about 36 hours, 357 turns). The CSVs in `data/` hold every
table here; `dotnet run analysis.cs` prints the totals.

## Headline

| Measure | Value | Scope |
| --- | ---: | --- |
| Wakes in the week | 3,026 (about 430 a day) | both |
| Wakes that ended with no reply | 1,749 (58%) | both |
| Share of token usage spent on silent turns | 57% | both |
| Same, current server only | 49% | current |
| Share of token usage not started by the owner | 80% | both |
| Input-equivalent tokens per silent turn | ~101k | both |
| Input-equivalent tokens per answered owner turn | ~97k | both |
| Total, the week | ~299M input-equivalent tokens over 2,894 transcript turns | both |

The one-line version: **a turn that decides to say nothing costs about as much as a turn that answers.**

## By trigger

![Share of usage by trigger](./figure-usage-by-trigger.svg)

| Trigger | Wakes | Silent | Share of usage |
| --- | ---: | ---: | ---: |
| Rechecks of waiting tasks | 477 | 95% | 25.7% |
| The owner's own messages | 727 | 5% | 20.5% |
| Chat news (batched) | 447 | 89% | 13.1% |
| A coding session finished | 514 | 78% | 10.6% |
| A worker needs the owner | 189 | 27% | 6.0% |
| App feeds and alerts | 109 | 88% | 4.3% |
| An important message | 124 | 77% | 3.7% |
| Resumed after compaction | – | – | 3.5% |
| Handoff from another room | 110 | 52% | 2.9% |
| Watch reminder | 52 | 83% | 2.3% |
| A worker finished | 120 | 12% | 2.3% |
| A task stalled | 39 | 95% | 1.4% |
| The agent's own check-in | 30 | 53% | 1.0% |
| Routine (brief and similar) | 20 | 20% | 0.9% |
| Urgent notice | 28 | 39% | 0.7% |
| Other | 40 | 78% | 1.1% |

Source: `data/wakes-by-trigger.csv`. Wakes and silent shares come from the message log; usage shares come from the
transcripts. "Resumed after compaction" is a turn the earlier server's sessions took after compacting, so it has no
wake count.

## By day

![Wakes per day](./figure-wakes-by-day.svg)

| | Sun 22 | Mon 23 | Tue 24 | Wed 25 | Thu 26 | Fri 27 | Sat 28 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All wakes | 229 | 376 | 483 | 566 | 478 | 576 | 318 |
| Silent | 150 | 185 | 303 | 306 | 248 | 395 | 162 |
| Silent share | 66% | 49% | 63% | 54% | 52% | 69% | 51% |
| Owner's messages | 30 | 83 | 59 | 172 | 155 | 106 | 122 |
| Rechecks | 70 | 65 | 65 | 59 | 60 | 97 | 61 |
| Coding session finished | 4 | 10 | 116 | 126 | 62 | 177 | 19 |

Source: `data/wakes-by-day.csv`, with every trigger. Friday's peak is the two servers overlapping. Saturday's drop in
"coding session finished" is the earlier server stopping; the current one never wakes on it (see `failures.md`).

## Context and cost per wake

| Measure | Value | Scope |
| --- | ---: | --- |
| System prompt (instructions, rules, lessons) | ~15.5k tokens | current |
| First call of a fresh session | 44 to 45k tokens | current |
| Average context per wake, all room sessions | ~200k tokens | both |
| Average context per wake: rechecks | 391k tokens | current |
| Average context per wake: chat news | 399k tokens | current |
| Largest session context reached (busiest room) | 719k tokens, never compacted | current |
| Compactions across room sessions (earlier server compacted near 270k) | 118 | earlier |
| Turns where the earlier server re-injected a memory summary | 611 (median ~4.5k tokens) | earlier |

Source: `data/context-and-cost.csv`.

### By trigger, current server only

| Trigger | Turns | Silent | Share of usage | Avg context |
| --- | ---: | ---: | ---: | ---: |
| The owner's own messages | 132 | 1 | 38.0% | 219k |
| Rechecks | 80 | 73 | 29.7% | 391k |
| Chat news | 65 | 63 | 11.5% | 399k |
| An important message | 20 | 11 | 4.7% | 415k |
| A worker needs the owner | 12 | 6 | 3.3% | 429k |
| A worker finished | 9 | 5 | 3.1% | 488k |

Here "silent" is a turn whose last text was exactly `NO_REPLY`, read from the transcripts.

## Rechecks in detail

| Measure | Value |
| --- | ---: |
| Recheck items in the week | 572 |
| Distinct tasks rechecked | 86 |
| Recheck wakes that ended silent | 95% |
| Tool calls per recheck turn (average) | ~3.1 |
| Output tokens per recheck turn (average) | ~1.5k, the most of any trigger |
| Tasks still waiting on the owner at week's end | 33 |
| "Still needs the owner" re-asks on those 33 | 355 (about 11 each) |
| Recheck pairs for one task in two rooms within 10 min | 35, all while both servers ran; 0 after |

## How often the agent reached for context (current server, 357 turns)

| Tool | Calls |
| --- | ---: |
| List stored facts | 3 |
| Recall search | 15 |
| Read open loops | 0 |
| Update a person's card | 60 |
| Ask the owner (incl. re-asks) | 235 |

Stored at the time: about 400 fact files and about 40 open loops. About 55% of the chats in news batches arrived
with no card for the person.

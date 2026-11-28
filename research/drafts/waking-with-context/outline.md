# Suggested outline

Headings with a one-line note each on what the section says, and which file in this pack backs it. A suggestion
only: reorder, cut or merge freely.

**Working title:** Waking with context: what an always-on assistant spends its turns on
**Alternative titles:** "The wake is the product" · "Most of an assistant's day is deciding to say nothing"

---

## Abstract
Three sentences: what a wake is, the headline (58% of wakes silent, 57% of usage), and the largest single cost
(rechecks). → `numbers.md` › Headline

## 1. The question: when should an assistant think?
Agents are usually studied per turn; an always-on assistant faces a question before the turn: when to wake, and
with what in front of it. → cite `yao2023react` for the turn-centred view

## 2. How a wake works
One events table, a 30-second tick, urgent kinds now and the rest after 90 seconds, one long-lived session per room.
→ `diagram.md` §1, `code-refs.md` › The wake loop

## 3. What a turn sees
A fixed ~30k-token top, a conversation that grows to hundreds of thousands of tokens, a thin slice for this turn;
everything else only through tools. → `diagram.md` §2 and §3, `numbers.md` › Context and cost

## 4. One week, measured
Method in one paragraph (one install, message log plus transcripts, the weights), then the two figures.
→ `README.md` › Where the material comes from, `figure-wakes-by-day.svg`, `figure-usage-by-trigger.svg`

### 4.1 Silence isn't cheap
A silent turn costs about what an answer costs, because the whole conversation is re-read; cite long-context
limits. → `numbers.md` › Headline and current-server table, `liu2024lost`

### 4.2 The biggest cost is re-asking
Rechecks: 26% of usage, 95% silent, about 11 re-asks for each task still waiting. → `numbers.md` › Rechecks in
detail, `diagram.md` §4

### 4.3 News is mostly not news
89% of batched chat wakes and 88% of feeds end silent. → `numbers.md` › By trigger

## 5. Where a wake loses its moment or its context
One short paragraph per case, each ending with its evidence. → `failures.md` §1–§5

### 5.1 The session that finished and told no one
Both failure directions in one story: the earlier server woke on every turn (noise), the current one never wakes
(silence). → `failures.md` §1

### 5.2 The wake a restart ate
Marking read before running; the owner's message survives a restart and an event doesn't. → `failures.md` §2

### 5.3 The loop that asks the same question twice a day
Rechecks with no memory of the last check, plus the routing side finding. → `failures.md` §3

### 5.4 The job picked up twice
Two pickers, no claim. → `failures.md` §4

### 5.5 Knowing but not seeing
Facts, loops and cards exist; the agent rarely reaches for them; the earlier server's re-injected summary as a
natural experiment. → `failures.md` §5, cite `packer2023memgpt`, `park2023generative`

## 6. What we'd change, in order
Ranked list: durable wakes, skip the model when nothing changed, wake once on session end, bound the session and
measure every turn, triage before the expensive session, enrich by entity. → `failures.md` fixes, ranked

## 7. What we'll measure next
A `turns` table, and a split of silent turns into "useless" and "silent but useful" (closed a task, updated a
record). → `failures.md` §7

## Limits
One install, one week, one owner, a server move mid-week; silence inferred from order; weights aren't a bill.
→ `README.md` › Caveats

## Related work (for the bibliography)
Memory layers and retrieval for agents (`packer2023memgpt`, `park2023generative`, `lewis2020rag`), long contexts
(`liu2024lost`), rank fusion as used by recall (`cormack2009rrf`). → `references.bib`

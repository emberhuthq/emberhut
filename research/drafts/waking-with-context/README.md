# Source pack: waking with context

Material for a research piece on how Emberhut decides **when** to wake its agent and **what** it puts in front of it.
It is not the piece: the prose is to be written by hand from this pack.

**Not published.** The research site publishes only `research/<folder>/index.md`. This pack sits one level deeper and
has no `index.md`, so it never reaches the site, not even as a draft. To start the piece, make a new folder such as
`research/2026-12-waking-with-context/`, copy in the figures, `data/`, `analysis.cs` and `references.bib` you want,
and write its `index.md` there (see `research/2026-11-template/` for the front matter).

## What's here

| File | What it holds |
| --- | --- |
| [`outline.md`](outline.md) | A suggested outline: section headings, each with a one-line note on what goes there and which material backs it |
| [`diagram.md`](diagram.md) | The system diagrams as Mermaid: wake to reply, what a turn contains, and where each source of context sits |
| [`numbers.md`](numbers.md) | Every number in the pack as tables, with its scope and how it was counted |
| [`code-refs.md`](code-refs.md) | Code references for each part, as links to the commit that was read |
| [`failures.md`](failures.md) | Failure cases: what happens, where in the code, the week's evidence, and changes that would fix it |
| `figure-usage-by-trigger.svg` | Share of the agent's token usage by what woke it, with each trigger's silent share |
| `figure-wakes-by-day.svg` | Wakes per day for the week, split into replied and silent |
| `data/*.csv` | The aggregate tables behind the figures and `numbers.md` |
| `analysis.cs` | Prints the totals and redraws both figures from `data/`: `dotnet run analysis.cs` in this folder |
| `references.bib` | Related work worth citing (memory layers, long contexts, retrieval, rank fusion) |

## Where the material comes from

- **Code:** the server and core crates at commit
  [`e9968e4`](https://github.com/emberhuthq/emberhut/tree/e9968e4/crates), which is what ran during the measurement.
  The runner was read at [`1097d0f`](https://github.com/emberhuthq/emberhut/tree/1097d0f/crates/emberhut-runner).
- **Numbers:** one install, 22 to 28 November 2026, eleven rooms.
  - Wakes come from the server's message log: each event message is one wake, and each owner message is one turn. A
    wake counts as silent when no reply follows it in that room before the next wake.
  - Token usage comes from the agent's own session transcripts. Each model call is counted once and weighted to
    input-equivalent tokens: input ×1, cache write ×1.25, cache read ×0.1, output ×5.
- **Two servers in one week.** During the week the install moved from an earlier server to the current one; for
  about 17 hours both ran. `numbers.md` marks which figures cover both servers and which the current one only.
- **Only totals are kept.** No names, chats, people, task ids or times of day beyond what the failure cases need
  to make sense.

## Caveats to carry into the piece

- One install, one week, one owner's habits, in the middle of a server move.
- "Silent" is inferred from message order. Some silent turns still did useful work: they closed a task or updated a
  record without saying anything.
- The token weights approximate relative price; they are not a bill.
- The server itself records no per-turn usage, which is a finding in its own right; see `failures.md`.

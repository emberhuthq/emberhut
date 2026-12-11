# 0037. Workers on the ACP agent: the same worker, the same steps, the same gate

- Status: Proposed
- Date: 2026-11-29
- Builds on: [ADR 0018](0018-workers-ultra-and-guard-rails.md) (a CLI session per task, the
  gate before a worker's outward steps)

## Context

A room's assistant can already answer on an agent that speaks the Agent Client Protocol (ACP)
in place of the agent CLI, when the room's model is one of that agent's (a Gemini model). The
assistant's workers (one session per assistant task, `services/workers`) still ran only on the
agent CLI, so a task given a Gemini model, or a default model of the ACP agent's for tasks, ran
on Claude anyway and took a Claude account's slot.

A worker is unattended and does real work: the guard rails of ADR 0018 (outward commands
refused unless the owner's words cover them, the gate before each shell command, a configured
agent's tools kept to its folders) are what makes that safe. The ACP agent's own
"skip permissions" mode, which the rooms use, would bypass all of it.

## Decision

A worker runs on the ACP agent when its model is one of the ACP agent's: the task's own model,
else the default tasks model (`defaultTasks` in `/api/providers/preferences`), else
`OPENSECOND_WORKER_MODEL` when it names one of the ACP agent's models. Otherwise it runs on the
agent CLI, as before.

- **The same worker.** The session's system prompt gets the workers' rules appended; the
  worker endpoint (`POST /mcp/worker`, which now honours the flat-schemas header as the room
  endpoint does) is passed over the protocol with the task's token. The brief is the session's
  prompt; the run ends with that prompt. No Claude account is used.
- **The same steps.** The run is written to the task's turn file as the agent CLI's stream-json
  lines (`init`, the words, each tool call and its result, `result`), so the steps, the live
  status and the wrap-up read it unchanged.
- **The same gate.** The agent runs with its permission prompts on (`--dangerously-skip-permissions`
  is dropped from its arguments for workers). Each `session/request_permission` is answered by
  the server: the outward commands of the deny list refused outright unless covered, each shell
  command then through the same gate as the agent CLI's hook (which puts up the owner's card for
  an outward step), only the server's own MCP tools from outside, and the configured permission
  mode applied to everything else.
- **Resume and stop.** The session id is kept as `acp:<id>`, so a follow-up run (the owner's
  answer, a new brief) resumes it with `session/resume` and a session of the other engine is
  never handed to it; a session that can't be resumed starts anew, told to read its task first.
  A stopped worker sends `session/cancel` and is ended after a short grace.
- **What stays on the agent CLI.** A configured agent's task and an ultra run, whatever their
  model. The ACP agent asks only about the steps it chooses to ask about: the one this was built
  against asks before every shell command and before files outside its workspace, but never
  before files in its workspace or the temporary folder, or before reading the web, so a
  configured agent's files can't be kept to its folders; and an ultra run's sub-agents are
  counted from the agent CLI's stream.
- **No silent fallback.** A task on a Gemini model on a server with no ACP agent isn't started,
  with why; a run the ACP agent can't take (its sign-in, its plan's limit) ends with why, and the
  owner is asked whether to try again, as for any worker that stops without finishing.

## Consequences

- A permission's answer carries no reason, and the ACP agent ends its turn at a refused step.
  The reason is written to the run's steps, and a turn that ended with steps held back gets a
  follow-up prompt in the same session saying what was held back and why (three a run at most),
  so the worker carries on with the rest and asks for the outward step.
- The ACP agent's own judgement of which steps to ask about is part of the safety of a worker
  on it: a new version of the agent that asks less would let more through without the gate.

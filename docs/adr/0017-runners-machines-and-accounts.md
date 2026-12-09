# 0017. Runners on other machines: their sessions, machines, accounts and jobs

- Status: Proposed
- Date: 2026-11-26
- Specified in: [api.md, "Runners"](../api.md#runners), ["Machines"](../api.md#machines), and
  the state's `sessions`, `mySessions`, `machines`, `accounts`, `usage`, `assistantAccount` and
  `account`.

## Context

A runner is a program on one of the person's machines that runs coding-agent sessions. The
server drives its runners over each runner's own HTTP API (`POST /sessions`, `POST
/sessions/{id}/send|stop|interrupt|settings`, `GET /sessions/{id}/transcript|live`, `GET
/folders`, `GET /branches`, `GET /accounts`, `DELETE /accounts/{id}`, `GET /jobs`, `GET /files`, `PUT
/sessions/{id}/files`), and the runners tell it what happens (`POST /api/runner/events` for
every change of a session, `POST /api/runner/machine` every 20 s with a sample of the machine,
`GET /api/runner/mcp` for the MCP servers their sessions get too). Around that the apps show
the sessions (the list,
a transcript, a live stream, the person's replies and their own new sessions with folder and
branch pickers), each machine's capacity, the assistant's accounts and their use, the
background jobs, the MCP servers and skills switches, and the Environments page.

ADR 0007 says how anything reaches a server: by one of its routes, direct or through the relay,
proving the machine first. ADR 0002 left out a shared server key and said that
programs on the person's machines would get keys of their own when their routes came. ADR 0013
made every coding thread, the runners' sessions included, a row of `threads`.

## Decision

### Transport

- **Runners use a configured, trusted address with their own token; they don't follow ADR
  0007's route rules yet.** ADR 0007 has a client prove the machine on a route (the probe,
  answered with the machine's key) before it sends a token there. Runners don't do that: they
  neither know nor pin the machine's key. So each side reaches the other at an address it is
  configured with (the runner, the server's; the server, the runner's `--runner NAME=URL`),
  and each such address must be one the operator trusts: `https://` with a certificate the
  caller checks, or a network that already limits who can connect and listen (loopback, a VPN,
  a private network). A runner's token is a bearer secret: whoever reads it on the way can
  report as that runner and read the MCP servers it is given, and the server sends it to
  whatever answers at the runner's address.
- **A runner token never goes through the relay.** The relay ends TLS and sees every header,
  `Authorization` included (ADR 0007, "TLS, and what the relay sees today"), and a runner
  can't tell a relayed route from a direct one without the machine's key. A runner is not
  configured with the server's relay address, and `--runner` never names one; runners use
  direct routes only. When runners pin the machine's key (and the relay carries only sealed
  traffic, as ADR 0007 plans), they can pick routes as ADR 0007 says, the relay included; that
  change is the runner's and needs no new route on the server.
- **Each runner has its own token, not a shared key.** `--runner-tokens` (`EMBERHUT_RUNNER_TOKENS`)
  names a file of `NAME=TOKEN` lines, read again whenever its modification time or size
  changes (one look at its metadata per request), so a new token works without a restart.
  A presented token is compared with each runner's in constant time (`subtle`).
  `POST /api/runner/events`, `POST /api/runner/machine` and `GET /api/runner/mcp` take
  `Authorization: Bearer <token>` and nothing else (a device's session is refused with 401
  `runners use their token`); the token says which runner it is, and a runner may only report
  for itself (another runner's name is 400). The tokens are kept as text rather than as hashes
  (ADR 0002's suggestion for program keys) because the server presents the same token to the
  runner when it calls it; the file's permissions are the operator's to set.
- **The server calls a runner at its configured address, or over the runner's own
  connection** (below, "The runner's own connection"). `--runner NAME=URL`
  (`EMBERHUT_RUNNER`) for each, `--runner-name NAME=WORDS` (`EMBERHUT_RUNNER_NAMES`) for its machine in
  words, as the Mac helper (ADR 0012) and the coding-thread app (ADR 0013) are configured, not
  discovered. A runner the server can't reach still reports; what needs the server to call it
  (a transcript, the pickers, sending a turn) answers 502 with why until it can. The runners'
  HTTP API is behind a trait (`RunnerApi`, `HttpRunners` over reqwest, a fake in the tests).
- No route row needed superseding for ADR 0007: the runner routes are plain routes with a key
  per runner behind them, and the trusted path above is the condition for using them.

### Pairing a runner at run time

- **A runner can be paired with a one-time code instead of configured.** A signed-in device
  asks for a code (`POST /api/runners/codes`), or `emberhut-server pair-runner` prints one on
  the server's machine; the runner trades it, with its name, the address the server calls it
  at, its machine in words, platform and version, for a token (`POST /api/runner/pair`, no
  session). The server keeps the runner in its database (`paired_runners`) and the token as
  text beside it, for the same reason as the tokens file: it presents the token whenever it
  calls the runner. Editing the server's flags and tokens file for every machine asks for a
  shell on the server and a restart for `--runner`; a code asks for neither.
- **The codes are device codes' twins, kept apart.** Eight characters, ten minutes, once, only
  their hashes stored (`runner_codes`), and the same brake on wrong codes, but a table and a
  brake of their own: a runner's code never signs a device in (which would give a session
  over everything), guessing one kind doesn't lock out the other, and a code is used up in the
  same transaction that keeps the runner.
- **A name another runner has is never taken over.** The runner is paired under the first free
  one of `name-2` ... `name-99` and is told which, the name it reports by from then on. Letting
  a code replace an existing runner's row would let whoever holds any code redirect the
  server's calls for that runner, its sessions' turns and files included, to an address of
  their own. A runner installed again therefore pairs under a new name; the old one is
  forgotten from the apps (`DELETE /api/runners/{name}`, its token refused at once).
- **Paired runners are runners like configured ones.** One registry puts the configured runners
  first and the paired ones after; every route, tool and the regular look reach them the same
  way, and a presented token is looked up across both in constant time. A name both give is
  the configured runner's (pairing never makes one; only a configuration changed afterwards
  can). The rows are read when the server starts and kept in memory, changed with each change
  the server makes, so naming and calling a runner doesn't wait for the database.
- **The code's answer names the address the runner is to use.** The app's own when it sends
  one, else the public URL or the listen address when another machine can reach them, else
  the address the request came in on over the server's own listener; a relayed request's
  address is never used, as a runner's token never goes through the relay. When only a
  loopback address is known the answer says it isn't reachable from elsewhere, rather than
  hand out lines that can't work on another machine. The transport rules above still hold:
  the address must be a trusted path.

### The runner's own connection

- **A runner the server can't call dials out instead.** The server calling each runner at an
  address fails for the usual home machine: behind NAT, with no address another machine
  reaches. Such a runner (its `connect` setting, on by default when it names no address
  another machine reaches) opens a WebSocket to the server, `GET /api/runner/connect` with its
  token, and keeps it open, dialing again after a drop (1 s, then twice as long each time, 30
  s at most). The route takes the token as `/api/runner/events` does, and keeps one
  connection per runner: a new one replaces the old.
- **What goes over it is the runner's HTTP API, unchanged.** The server sends the very
  requests it would make at the runner's address (`{ type: "request", id, method, path,
  query, headers, body | streamed }`, its token in `headers` as over HTTP), and the runner
  runs each through its own router, so every route, the token check included, answers as it
  does over HTTP. Answers come back as frames: a head (`status`, `headers`), the body in binary
  messages (a kind byte, the request's id in 8 bytes, at most 64 KiB of the body), and an end
  (with `error` when the body broke off). An upload's body goes the same way from the server,
  with its own end; the server's `cancel` drops a request on the runner (an app closed a live
  stream). Binary rather than base64 in text: a 200 MB file stays 200 MB on the way and neither
  side encodes it. Many requests run at once, each under its id; a caller that falls 5 s behind
  reading its answer loses that request rather than hold up the others. The runner pings every
  20 s; either side counts a connection silent for 60 s as gone. The frames are
  `emberhut_api::runner::link`.
- **The server prefers the connection, then the address.** `services::runner_links` keeps the
  live connection of each runner; `LinkedRunners` (in `services::runner_api`, over the
  configured and paired runners) sends every call to a connected runner over it, with the same
  timeouts (30 s for a call, 20 minutes for a file, 5 s for health) and the same refusals (the
  runner's status and `{ error }`). A call under way when the connection drops fails as
  unanswered ("didn't answer (the connection dropped)"); the next goes to the runner's address,
  if it has one. Health over the connection counts as reachable.
- **A paired runner may have no address at all.** Pairing's `url` may be empty or `connect`:
  the runner is kept with an empty address and reached only while it is connected; a call
  otherwise fails as unanswered ("it isn't connected"). Forgetting it closes its connection.
  The code's `reachable` still says whether another machine reaches the server's address: the
  runner must reach it to dial out.
- **The relay still isn't used.** The connection carries the runner's token (in the upgrade)
  and, in each request, the server's; through the relay, which ends TLS and reads every header
  (ADR 0007), both would be readable there. The rules of "Transport" hold for the server's
  address the runner dials: `https://` with a certificate the runner checks, or a network that
  limits who connects. The runner dials the same address it reports to; the relay becomes a
  route for runners only when it carries sealed traffic and the runner pins the machine's key.

### Sessions

- A runner's event carries the session and its turn as they are now, so taking one twice
  changes nothing. It becomes the session's thread through `ThreadService::record` (a
  followed session's end is news for the assistant): what it was asked (without the server's
  status-line ask), what it is doing, its latest answer and status line, its question, its
  account, folder and branch, and for the person's own sessions their model and effort. A note
  or an account move goes to the activity log.
- The sessions list, the state's `sessions` (running and queued first, 30 at least) and
  `mySessions` (the person's own, 40 at most) read those threads. The transcript, the live
  stream, the reply, stop, interrupt and settings pass through to the session's runner, with
  what the server knows added (the machine in words, the account's name). The person opens
  their own sessions on the machine and in the folder they pick.
- The assistant's tools `thread_start`, `session_read`, `session_send`, `session_send_file` and
  `session_stop` do the same for the assistant. `thread_start` skips a machine that is offline
  or too full (the `machines` rules) unless forced, starts the session followed, and names the
  task in the session's meta.
- A session's id goes into a runner's path only as a `SessionId`: `r-` and lowercase hex
  digits, checked once, whether it came from a route or from a tool's arguments. A path is
  joined to the runner's address and sent with its token, so an id with `/`, `.`, `?` or `#`
  in it would otherwise reach another of the runner's endpoints; the tools' ids come from the
  assistant, which a prompt injection may steer.
- Reading (the lists, a transcript, the live stream, the pickers, the Machines view, the
  accounts, the jobs, the switches and Environments pages, and "Check now", which only asks
  for a fresh look) passes report mode's gate like any route. Everything that acts needs a signed-in device in either auth mode, since a session
  run on a runner can run code on its machine and read files there: opening a session,
  replying, stopping, interrupting and changing one, a worker's reply and stop, stopping a
  job, pinning the assistant's account, turning a server or skill off, and the `stopTask`
  settings action. Without a session they answer 401 `signIn`, as enforce mode does.

### Machines and accounts

- Each machine's latest sample (`machine_latest`) and a day of 5-minute points, each the worst
  of its samples (`machine_points`), are kept. The states, warnings, words and limits are in
  `emberhut-core::machine`. The state's `machines` is each machine's error
  at the last look: the coding-thread app's machines, then the runners'.
- Every runner keeps its own list of accounts and looks at their use itself. The server reads
  each runner's list every minute (`GET /accounts`, its logins never kept) into `usage`, one row
  per machine and account, and "Check now" asks every runner to look again (`POST
  /accounts/check`, at most once in 2 minutes). Removing an account from the apps (`DELETE
  /api/accounts/{id}`, optionally `?machine=`) asks each runner to take it off its list
  (`DELETE /accounts/{id}`; the agent's login folder stays on that machine), forgets its rows,
  takes it out of the server's own failover pool (kept as a pref, so a restart leaves it out of
  the configured accounts), clears the pin and the account Main runs on when they named it and
  nothing lists it any more, and names the runners that couldn't be reached: they keep it until
  it is removed there. The person's pin of the assistant's account is a
  pref (`prefs`, under keys of this server's own); the state's account the assistant runs on
  (`assistantAccount` on the wire, listed in `emberhut_api::wire`)
  and `account` say which account the assistant runs on and its use. No account is named in the code: the ids,
  names and scopes are the runners'.

### Files, jobs, switches and Environments

- Files go into a session's inbox with a reply or `session_send_file` (only from the uploads,
  home and `/tmp` folders, 200 MB at most). Never sent, whatever is asked: the secrets folder,
  the database and its `-wal`, `-shm` and `-journal` files, the machine's key (`machine.key`
  beside the database, or `EMBERHUT_MACHINE_KEY`), the configured token and key files (the
  runners', the coding-thread app's, the Mac helper's and the runners' MCP servers file), the
  agent accounts' configuration directories (`ID=DIR`, where the CLI keeps its login), and
  the home's `.ssh`, `.gnupg`, `.aws` and `.config`. Each is resolved to its real path when the
  server starts, and a file is compared by its real path, so a link in `/tmp` or the home
  folder doesn't take one out. The set is one (`services::private::PrivatePaths`), and the
  chat's `send_file` refuses the same files. Files brought from a runner land in `uploads/<machine>-<8 hex>/<name>` (the same file,
  unchanged, once: `pulls`). `GET /uploads/{path}` serves such a path, one level deep and only
  in a real folder of the uploads folder.
- The background jobs are the runners' sessions with a turn on and what each runner lists of
  its machine (`GET /jobs`); stopping one asks its runner.
- The switches keep the MCP servers and skills turned off, give them to every session the
  assistant starts and push them to the runners (`POST /off`). The Environments page lists the
  runners, the coding-thread app's machines and the assistant's accounts, with "Check now".
- What belongs to the assistant's runtime is behind small traits it implements (`services::
  workers_view`): a worker watched as the session `w-<task>` (its steps, a reply, stop), the
  `stopTask` settings action, and the session's live MCP status and reconnect. The worker
  runtime (ADR 0018) and the agent runtime (ADR 0014) implement them; without an agent CLI the
  server runs with the `NoWorkers` stand-in, so every `/api/runner/sessions/w-{id}/...` route
  answers 404 `no such task` and `stopTask` stops nothing. The routes and the action are tested
  against a fake runtime too.

### Left out, on purpose

- Scanning the server's own host for jobs (its service manager's units, agent processes and the
  ports they serve) and clearing failed units from there. This server doesn't manage the service
  manager of the machine it runs on (it may run in a container, or on another system): a runner on
  that machine lists its jobs like any other.
- Account rotation details of one installation (named accounts, a provider's pay-per-token
  account, work kept to certain accounts by client) are the runners' business, not the
  server's. Its machine-trouble events, a turn's run on its task, the task links and the
  projects' runner folders wait for the assistant's events, tasks and projects.

## Consequences

- The apps' Sessions, Machines, Usage, MCP servers and skills, and Environments screens work
  for anyone who configures runners.
- A runner speaks the runner API above with its own token.
- Each new configured runner needs a line in the tokens file on the server and the same token
  on the runner; revoking one is deleting its line. A paired runner needs only a code from
  the apps or the server's command line; revoking one is forgetting it there.
- A runner and the server need a trusted path between them. A runner outside the person's
  own networks reaches the server over TLS at a public address, never through the relay,
  until runners pin the machine's key.

## Left out of the contract

- `POST /api/jobs/clear`: clearing failed service-manager units on the server's own host,
  which this server doesn't scan or manage (see "Left out, on purpose").

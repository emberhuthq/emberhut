# 0041. Three-Plane Desktop Infrastructure UX

- Status: Accepted
- Date: 2026-12-06
- Builds on: [ADR 0017](0017-runners-machines-and-accounts.md) (runners, machines, and accounts), [ADR 0030](0030-the-hut-inside-the-app.md) (local hut sidecar), [ADR 0040](0040-electron-desktop-and-design-system.md) (Electron desktop and Design System)

## Context

Underneath the primary Work plane (`Rooms`, `Needs you`, `Tasks`, `Approvals`), OpenSecond Desktop accumulated eight overlapping infrastructure surfaces: `Huts & Machines`, `Working Jobs`, `Environments`, `Scheduled`, `Devices`, `Connections & MCP`, `Chrome Profiles`, and `Accounts & Quotas`.

This fragmentation caused two usability problems:

1. **Overlapping mental models.** Users had to guess whether a running session lived under `Huts & Machines`, `Sessions`, `Working Jobs`, or `Scheduled`, and whether a tool integration lived in `Environments`, `Connections & MCP`, `Chrome Profiles`, or `Accounts & Quotas`.
2. **Health treated as a separate destination (`"Environments"`).** Rather than surfacing health inline on each machine, job, or integration, `"Environments"` existed as an ambiguous top-level screen mixing data sources, helper daemons, and account checks.

## Decision

We organize all Desktop infrastructure underneath the Work plane into **three mutually-exclusive, orthogonal planes**, governed by a **Health-as-an-Attribute** rule and an explicit cross-linking contract.

### 1. Three orthogonal infrastructure planes

1. **Compute → `Machines`** (`{ kind: "machines" }`)
   - Owns *where* work runs: this computer's role (`Central Hut`, `Central Hut + Local Runner`, or `Remote Client`), paired hosts/runners, hardware telemetry (CPU, memory, GPU, disk, battery, runner cap), host-level sessions, and pairing (`Add machine`).
2. **Execution → `Activity`** (`{ kind: "jobs" }`, with `{ kind: "scheduled" }` routed directly into its `Scheduled` tab)
   - Owns *what is running or scheduled* across machines through four top-level tabs: `Running` (task workers, active sessions, and detached units), `Sessions` (runner coding sessions), `Services` (always-on servers, feeds, and listeners), and `Scheduled` (watches, check-ins, recurring routines, and quiet hours).
3. **Capabilities → `Connections`** (`{ kind: "settings", pane: "connections" }`)
   - Owns *what accounts, apps, and tools are wired up*: a Model Accounts & Quotas summary/health overview, built-in apps & plugins (Gmail, Slack, WhatsApp, Calendar, Chrome, Mac Helper, Runners, MCP), Chrome Profiles quick status and management link, curated installable MCP plugins, and toggleable agent skills — each with inline status, last error, `Check now`, and `Reconnect` / `Configure`.

### 2. Health-as-an-Attribute rule and retiring `"Environments"`

- **Health lives on the object and in one calm footer summary.** Rather than creating a separate top-level "Health" or "Environments" noun, each plane displays health inline on its own items (machine status/warnings, failed jobs, connection/account state).
- **Cross-cutting `System Health` footer pill & popover.** The static footer dot in `WorkspaceSidebar` is replaced by a `System Health` control:
  - **0 issues:** remains subtle and quiet (a small green dot with tooltip `"All systems healthy"`).
  - **>= 1 issue:** renders a compact amber or red pill (`"N issues"`) aggregated from offline/low/warn machines, failed background jobs/workers, and down/warn connections, outdated Chrome profiles, or signed-out/limited/high-usage model accounts.
  - Clicking opens a popover grouped strictly by plane (`Machines`, `Activity`, `Connections`) showing **only** items needing attention, with a `"Check now"` refresh action and 1-click navigation to the affected resource.
- **Retiring `"Environments"` as a user-facing noun.** `"Environments"` is removed from top-level navigation and Spotlight view labels. `EnvironmentDetailPage` is reframed in the UI as **Connection Diagnostics** (opened via `Inspect` / `Connection Diagnostics` or `opensecond://environment/<id>`).
- **Full API and deep-link compatibility preserved.** The Rust HTTP API (`GET /api/environments`, `POST /api/environments/check`), DOM diagnostic test hook (`data-testid="environment-detail-page"`), and all `opensecond://` deep links remain backwards-compatible:
  - `opensecond://machines`, `opensecond://huts` → `Machines`
  - `opensecond://jobs`, `opensecond://working`, `opensecond://activity` → `Activity` (`Running`)
  - `opensecond://scheduled` → `Activity` (`Scheduled` tab)
  - `opensecond://environments`, `opensecond://environment/<id>` → `Connection Diagnostics`
  - `opensecond://connections`, `opensecond://plugins`, `opensecond://plugin/<id>`, `opensecond://settings/...` → `Connections` / specific settings pane

### 3. Cross-linking contract between planes

- **`Machines` →** Session Viewer (`{ kind: "session", sessionId }` from active session rows in `HutCard`), `Activity` (`{ kind: "jobs" }`), and `Settings → Devices, Hut & Runners` (`{ kind: "settings", pane: "devices" }` from the role banner).
- **`Activity` →** `Machines` (`{ kind: "machines" }` via clickable machine chips on job, worker, and session rows), `Task Detail` (`{ kind: "task", taskId }` via clickable task badges), `Session Viewer` (`{ kind: "session", sessionId }` from `Sessions` tab), and `Job Detail` (`{ kind: "job", jobId }`).
- **`Connections` →** `Connection Diagnostics` (`{ kind: "environment", environmentId }` via `Inspect` / `Connection Diagnostics`), `Settings → Accounts & Quotas` (`{ kind: "settings", pane: "account" }`), `Settings → Model & Credentials` (`{ kind: "settings", pane: "credentials" }`), `Settings → Chrome Profiles` (`{ kind: "settings", pane: "chrome" }`), and `Machines` (`{ kind: "machines" }` from Runner connections).
- **`System Health` popover →** jumps directly to `{ kind: "machines" }` (`Machines`), `{ kind: "job", jobId }` / `{ kind: "task", taskId }` / `{ kind: "jobs" }` (`Activity`), or `{ kind: "environment", environmentId }` / `{ kind: "settings", pane: "account" | "chrome" }` (`Connections`).

## Consequences

- **Clearer navigation and lower cognitive load.** The sidebar `More` section consolidates four scattered infrastructure entries (`Huts & Machines`, `Working Jobs`, `Scheduled`, `Environments`) into three orthogonal destinations (`Machines`, `Activity`, `Connections`).
- **Faster fault triage.** Users notice problems in one quiet footer pill without polling four separate pages, and jump straight to the exact failing machine, job, account, or connection diagnostic.
- **Zero server churn.** Because all routes map cleanly onto existing `/api/machines`, `/api/jobs`, `/api/scheduled`, `/api/environments`, `/api/switches`, `/api/setup`, and `/api/state` endpoints, no backend protocol changes are required.

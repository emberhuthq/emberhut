# 0040. Electron Desktop and Foundational Design System

- Status: Proposed
- Date: 2026-12-03
- Builds on: [ADR 0003](0003-monorepo-layout.md) (monorepo layout), [ADR 0006](0006-report-webview.md) (HTML report rendering), [ADR 0030](0030-the-hut-inside-the-app.md) (local hut sidecar), [ADR 0036](0036-restarts-keep-turns.md) (clean drain on shutdown), [ADR 0038](0038-conversation-tree-and-hut-execution.md) (conversation tree and live stream), [ADR 0039](0039-static-release-feeds.md) (static release feeds)

## Context

The native GPUI desktop application (`apps/desktop`) shares Rust domain types with `emberhut-server`, but several desktop product requirements collide with GPUI's rendering and platform primitives:

1. **Native text selection and partial quoting.** Users expect standard OS text selection inside markdown prose, tables, and fenced code blocks, as well as partial quote-reply triggers built on DOM ranges.
2. **Cross-platform HTML report rendering.** Under [ADR 0006](0006-report-webview.md), rich HTML reports render inside a sandboxed web view on macOS only and degrade to simplified rich text on Windows and Linux. A Chromium-backed renderer renders interactive HTML reports identically across macOS, Windows, and Linux inside one compositor tree without native overlay clipping issues.
3. **Accessibility and keyboard semantics.** Standard HTML/ARIA roles, roving tabindex, screen-reader announcements, and `:focus-visible` focus rings are built into the web platform rather than re-implemented per custom canvas widget.
4. **Shared TypeScript architecture.** The mobile app (`apps/mobile`) and browser extension (`apps/extension`) already share TypeScript API patterns, dialect rewriting, theme contrast math, and SSE v3 live-turn state reducers. Moving the desktop shell to React + TypeScript unifies frontend engineering while leaving the Rust server, core, database, runner, and relay crates unchanged.

## Decision

We introduce `apps/desktop-electron` (`@emberhut/desktop-electron`) as the next-generation desktop shell built on Electron, React 19, TypeScript (strict), Vite, and Tailwind CSS v4, communicating exclusively over HTTP/SSE with `emberhut-server`.

### 1. Rust backend untouched; `emberhut-server` remains the local hut sidecar

- All Rust backend and core crates (`crates/emberhut-server`, `crates/emberhut-api`, `crates/emberhut-db`, `crates/emberhut-core`, `crates/emberhut-runner`, `crates/emberhut-relay`) remain untouched.
- The Electron main process contains **zero** SQLite, Recall, MCP, embedding, or agent-runner logic.
- When running locally, Electron manages the `emberhut-server` binary exactly per [ADR 0030](0030-the-hut-inside-the-app.md):
  - Discovery order: bundle executable directory (`Contents/MacOS/` on macOS, `resources/bin/` or executable directory on Windows/Linux), then `EMBERHUT_SERVER_BIN`.
  - Loopback port probing across `18990..19010` using `GET /health` and `GET /api/connect/probe` to reuse an existing hut matching the local `machine.key` without colliding with other local servers.
  - Same `hut.json`, `emberhut.db`, `secrets/`, and log file locations so users switching between GPUI and Electron share one local hut state.
  - Pairing via `emberhut-server pair --json` exchanged over `POST /api/auth/pair`.
  - Clean `SIGTERM` drain on shutdown per [ADR 0036](0036-restarts-keep-turns.md) (wait up to 15 s on explicit stop; non-blocking `SIGTERM` on app quit; `taskkill /PID <pid> /T /F` on Windows).

### 2. Single-window memory discipline and bundle size guardrails

To control Electron memory footprint and installer size:

- **Single `BrowserWindow` architecture.** The app uses one `BrowserWindow` (zero hidden renderer windows or auxiliary background `BrowserWindow` instances). Secondary GPUI windows (Browser, Calendar, Sessions, Dark, Diary, Party, Quick Note) map onto dedicated workspace routes, split drawers, or dialogs inside the main window.
- **Virtualized long lists.** Message histories, task boards, and session transcripts use `@tanstack/react-virtual`.
- **Code splitting.** Secondary routes and heavy inspectors load lazily via `React.lazy()` so cold startup parses only the shell, design system, and active workspace view.
- **Packaging guardrails (enforced in Phase 5).** Per-architecture builds only (never universal fat binaries), Chromium locale stripping (`en-US` / configured locales), `asar` bundling, and automated CI budgets for unpacked size and idle RSS.

### 3. Security boundary and typed IPC

- Every `BrowserWindow` enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`.
- Renderer CSP restricts scripts to `'self'`, disables plugins (`object-src 'none'`), restricts `base-uri` to `'self'`, and allows connections only to the configured Emberhut server origin and local loopback addresses.
- `will-navigate` is blocked from leaving the bundled renderer origin; external links route through `setWindowOpenHandler` and an explicit `https:` / `http:` / `mailto:` protocol allowlist to `shell.openExternal`.
- Preload exposes only a narrow typed `window.emberhut` bridge (`src/shared/ipc.ts`) covering platform metadata, frameless window controls, `safeStorage`-backed credential persistence, local `emberhut-server` sidecar lifecycle, native file open dialogs, notifications, external URL opening, and updater status hooks. All IPC arguments are validated in the main process before execution.

### 4. Foundational Design System and live Gallery

Before feature screens are ported, `apps/desktop-electron/src/design-system/` establishes:

- **Semantic CSS custom property layer** (`--eh-*`) synced 1:1 with `GET /api/theme` (`Paper` light/dark default, `Blue` light/dark, custom accents with WCAG AA verification, and all 4 ember tints: `ember`, `amber`, `coral`, `blue`). UI components never hardcode hex color literals.
- **Composable accessible primitives** (`Button`, `IconButton`, `Surface`, `Card`, `ListRow`, `Section`, `SectionHeader`, `Badge`, `Chip`, `SegmentedControl`, `Input`, `Textarea`, `Switch`, `Checkbox`, `Select`, `Popover`, `DropdownMenu`, `ContextMenu`, `Dialog`, `Drawer`, `Tooltip`, `Tabs`, `Toast`, `EmptyState`, `Skeleton`, `ProgressBar`, `SplitPane`, AST-rendered `Markdown`, `CodeBlock`, and `LivingEmberMark`).
- **Interactive Design System Gallery** built into the app for immediate visual verification across Paper Dark, Paper Light, keyboard focus rings, and reduced-motion mode.

### 5. Incremental parity and cutover

- `apps/desktop` (GPUI) remains completely intact on `main` across Phases 1–4.
- Feature parity is tracked in [`docs/desktop-parity-matrix.md`](../desktop-parity-matrix.md) across 5 milestone phases:
  1. Phase 1: Foundation, Design System, Design System Gallery, Electron shell, local hut sidecar, and core HTTP/SSE v3 client.
  2. Phase 2: Workspace shell, flagship chat (`LiveTurnV3` Chronicle Spine, subagents, plan dock, pinned messages, text-selection quoting, message queue / interrupt mode, composer, attachments, dictation, runtime capsule, HTML report pane).
  3. Phase 3: Core productivity views (`Needs you`, `Tasks` + task plans, `Sessions`, `Approvals`).
  4. Phase 4: Remaining feature parity (`Projects`, `Goals`, `People`, `Report`, `Huts`, `Working`/`Jobs`, `Scheduled`, `Calendar`, `Diary`, `Quick Note`, `Party`, `Dark`, `Browser`, complete `Settings`, onboarding, file viewer, `emberhut://` deep links).
  5. Phase 5: `electron-builder` per-arch packaging, code signing/notarization, static release feed auto-updater wiring, full Playwright E2E parity sign-off, and GPUI retirement.

## Consequences

- **Consistent cross-platform UI.** macOS, Windows, and Linux share one React UI, native text selection, and sandboxed HTML report iframe rendering.
- **Higher baseline memory than GPUI.** Chromium adds baseline process overhead compared to GPUI; the single-`BrowserWindow` rule, virtualization, lazy routes, and locale stripping bound this cost explicitly.
- **Temporary dual desktop apps.** Until Phase 5 cutover, desktop changes targeting shipped GPUI users remain isolated in `apps/desktop`, while new desktop work lands incrementally in `apps/desktop-electron`.

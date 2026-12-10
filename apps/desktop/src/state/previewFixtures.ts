import type { PluginDescriptor } from "@/api/types/plugins.ts";
import { ROOM_ICON_PALETTE } from "@/design-system/theme/brandColors.ts";
import type {
  Approval,
  ChatMsg,
  EmberModel,
  EmberhutState,
  Issue,
  Live,
  PinnedMessage,
  ProviderInstance,
  ProvidersPage,
  QueuedMessage,
  RoomAccountPage,
  RoomRow,
  RoomTargetPage,
  RunnerSession,
  WorkRow,
} from "@/api/types.ts";
import {
  PREVIEW_ACCOUNTS,
  PREVIEW_AGENTS,
  PREVIEW_AREAS,
  PREVIEW_AUTH_DEVICES,
  PREVIEW_BROWSER,
  PREVIEW_CHROME,
  PREVIEW_CHROME_PAIRING,
  PREVIEW_EXTRA_PROJECTS,
  PREVIEW_NODE_CARD,
  PREVIEW_NODE_LINKS,
  PREVIEW_REPORT,
  PREVIEW_SCHEDULED,
  PREVIEW_TODOS,
  PREVIEW_USAGE,
} from "@/features/phase4PreviewData.ts";
import { previewAgentThreads, previewPersonalTasks } from "./previewWork.ts";

export const PREVIEW_REPORT_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Architecture Benchmark & Memory Profile</title>
  <style>
    :root { color-scheme: light dark; font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif; }
    body { margin: 0; padding: 24px 28px; background: #1e1915; color: #f5ede3; line-height: 1.55; }
    .card { padding: 14px; border-radius: 10px; border: 1px solid #3b3027; background: #26201b; color: #f5ede3; }
    p.muted { margin: 0 0 20px; color: #b7aa99; font-size: 13px; }
    html[data-eh-scheme="light"] body { background: #fffdf9; color: #1d1712; }
    html[data-eh-scheme="light"] .card { background: #f6f0e6; border-color: #dfd6c7; color: #1d1712; }
    html[data-eh-scheme="light"] p.muted { color: #6a5f53; }
    @media (prefers-color-scheme: light) {
      html:not([data-eh-scheme="dark"]) body { background: #fffdf9; color: #1d1712; }
      html:not([data-eh-scheme="dark"]) .card { background: #f6f0e6; border-color: #dfd6c7; color: #1d1712; }
      html:not([data-eh-scheme="dark"]) p.muted { color: #6a5f53; }
    }
    h1 { font-size: 20px; margin: 0 0 6px; letter-spacing: -0.02em; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(115px, 1fr)); gap: 10px; margin-bottom: 18px; }
    .kpi { font-size: 18px; font-weight: 700; margin-bottom: 3px; font-variant-numeric: tabular-nums; line-height: 1.2; }
    .label { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.72; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid rgba(150, 130, 110, 0.25); }
  </style>
</head>
<body>
  <h1>Electron + Rust Hut Runtime Profile</h1>
  <p class="muted">Single BrowserWindow shell paired with local emberhut-server sidecar over loopback SSE v3.</p>
  <div class="grid">
    <div class="card"><div class="kpi">1</div><div class="label">BrowserWindow</div></div>
    <div class="card"><div class="kpi">60 fps</div><div class="label">Text Stream Pacing</div></div>
    <div class="card"><div class="kpi">&lt; 10 ms</div><div class="label">SSE Handoff Latency</div></div>
  </div>
  <table>
    <thead><tr><th>Surface</th><th>Mechanism</th><th>Status</th></tr></thead>
    <tbody>
      <tr><td>Timeline</td><td>@tanstack/react-virtual dynamic row measurement</td><td>Verified</td></tr>
      <tr><td>Text Selection</td><td>Native DOM Selection API + quote excerpt pill</td><td>Verified</td></tr>
      <tr><td>Report View</td><td>Sandboxed iframe srcDoc inside resizable SplitPane</td><td>Verified</td></tr>
    </tbody>
  </table>
</body>
</html>`;

export const PREVIEW_ROOMS: readonly RoomRow[] = [
  { id: 1, name: "Emberhut", unread: 0, needs: 2, busy: false, active: true, goal: 1 },
  {
    id: 2,
    name: "Desktop Shell",
    unread: 2,
    needs: 1,
    busy: false,
    doing: null,
    active: true,
    goal: 2,
    project: 10,
    notifications: {
      mode: "important",
      priority: "time_sensitive",
      sound: "chime",
      preview: "full",
      icon: { kind: "geometry", shape: "orbit" },
    },
  },
  {
    id: 3,
    name: "Design System",
    unread: 0,
    needs: 0,
    busy: false,
    active: true,
    goal: 4,
    project: 11,
    notifications: { mode: "all", priority: "normal", sound: "default", preview: "full", icon: { kind: "geometry", shape: "hex" } },
  },
  {
    id: 4,
    name: "Local Hut Runtime",
    unread: 0,
    needs: 0,
    busy: false,
    active: true,
    goal: 3,
    project: 12,
    notifications: {
      mode: "all",
      priority: "normal",
      sound: "default",
      preview: "full",
      icon: { kind: "geometry", shape: "concentric", color: "#3E8A8F" },
    },
  },
  {
    id: 5,
    name: "Release Pipeline",
    unread: 0,
    needs: 0,
    busy: false,
    active: true,
    goal: 5,
    project: 13,
    notifications: {
      mode: "muted",
      priority: "passive",
      sound: "silent",
      preview: "room_only",
      icon: { kind: "geometry", shape: "prism" },
    },
  },
  { id: 6, name: "Research Notes", unread: 1, needs: 0, busy: false, active: true },
  {
    id: 7,
    name: "Launch Checklist",
    unread: 0,
    needs: 0,
    busy: false,
    active: true,
    notifications: {
      mode: "all",
      priority: "normal",
      sound: "default",
      preview: "full",
      icon: { kind: "badge", glyph: "✨", color: "#7C3AED" },
    },
  },
];

export const PREVIEW_MESSAGES_BY_ROOM: Record<number, readonly ChatMsg[]> = {
  1: [
    {
      id: 101,
      mine: true,
      time: "09:38",
      at: "2026-12-03T06:38:00Z",
      text: "Compare our virtualized timeline, quoting, pinning, and queue flows before opening PR 2.",
    },
    {
      id: 102,
      mine: false,
      time: "09:39",
      at: "2026-12-03T06:39:00Z",
      pinned: true,
      text: `Flagship chat parity is wired on top of the Phase 1 design system:

- **Virtualized history:** smoothly loads earlier pages via \`GET /api/history\` and supports jump-to-message highlights.
- **Native DOM text-selection quoting:** highlight any sentence in prose, lists, tables, or code blocks to surface the floating **Quote** pill or press \`⌘⇧Q\`.
- **Pinned messages & message queue:** optimistic pin/unpin bar, FIFO queued tray (the only place a queued message shows until its turn) with **Edit** / **Run now** / **Cancel**, and **Queue vs Interrupt & send** toggle.

| Capability | Server Contract | Desktop Target |
| --- | --- | --- |
| Live Stream | \`GET /api/live?v=3\` | Chronicle Spine + Plan Dock |
| Quoted Replies | \`POST /api/talk\` (\`replyQuote\`) | Excerpt badge + jump link |
| Busy Send Mode | \`POST /api/settings\` (\`busySendMode\`) | Queue tray + Interrupt toggle |`,
      refs: [
        {
          kind: "report",
          label: "runtime-profile.html",
          title: "Electron + Rust Hut Runtime Profile",
          url: "preview://runtime-profile.html",
        },
        {
          kind: "task",
          label: "E-204",
          title: "Verify SSE v3 authoritative turn handoff",
          task: 204,
        },
      ],
      trace: { steps: 6, files: 4, added: 184, removed: 12, commands: 2 },
      threads: [
        {
          room: 2,
          task: 204,
          key: "E-204",
          title: "Verify SSE v3 authoritative turn handoff",
          status: "working",
          planDone: 4,
          planTotal: 6,
          replies: 2,
          unread: 1,
        },
      ],
    },
    {
      id: 103,
      mine: true,
      time: "09:41",
      at: "2026-12-03T06:41:00Z",
      reply: {
        id: 102,
        mine: false,
        at: "2026-12-03T06:39:00Z",
        text: "Native DOM text-selection quoting: highlight any sentence in prose, lists, tables, or code blocks to surface the floating Quote pill",
        quoted: true,
      },
      text: "Confirmed — clicking the quoted excerpt scrolls back cleanly to message #102 and highlights it.",
    },
  ],
  2: [
    {
      id: 201,
      mine: true,
      time: "09:20",
      at: "2026-12-03T06:20:00Z",
      text: "Check Spotlight keyboard navigation and SplitPane clamping across narrow window sizes.",
    },
    {
      id: 202,
      mine: false,
      time: "09:22",
      at: "2026-12-03T06:22:00Z",
      text: "Sidebar SplitPane clamps between `190px` and `420px`, and the right-hand HTML Report pane clamps at `minPanel = 380px` while protecting `minChat = 360px`.",
      trace: { steps: 3, files: 2, added: 42, removed: 9, commands: 1 },
    },
  ],
  3: [
    {
      id: 301,
      mine: false,
      time: "Yesterday",
      at: "2026-12-02T14:10:00Z",
      text: "All components consume `--eh-*` CSS variables mapped directly from `/api/theme` (`Paper Dark`, `Paper Light`, and `Blue`).",
    },
  ],
  4: [
    {
      id: 401,
      mine: false,
      time: "Yesterday",
      at: "2026-12-02T11:05:00Z",
      text: "Rust `emberhut-server` sidecar owns SQLite, Recall, MCP, and agent runs on loopback `18990..19010`.",
    },
  ],
  5: [
    {
      id: 501,
      mine: false,
      time: "Yesterday",
      at: "2026-12-02T10:00:00Z",
      text: "CI validates `tsc`, ESLint `--max-warnings 0`, Prettier, Vitest, Vite renderer, and Electron bundles.",
    },
  ],
};

export const PREVIEW_PINNED_BY_ROOM: Record<number, readonly PinnedMessage[]> = {
  1: [
    {
      id: 102,
      mine: false,
      at: "2026-12-03T06:39:00Z",
      pinnedAt: "2026-12-03T06:40:00Z",
      text: "Flagship chat parity is wired on top of the Phase 1 design system: Virtualized history, Native DOM text-selection quoting, Pinned messages & message queue.",
    },
  ],
};

export const PREVIEW_LIVE_TURN: Live = {
  turn: 14,
  doing: "Running the layout checks",
  thinkingHeading: "Checking the plan dock alignment",
  thinking:
    "Checking header deduplication when a thinking heading matches generic working copy, verifying subagent cards stay compact at 2-column width, and confirming frame-paced streaming reveals smoothly.",
  startedAt: new Date(Date.now() - 28_000).toISOString(),
  text: "Auditing the live stream components now:\n\n- **Phase word**: one shimmering word beside the live mark, with no clock.\n- **Plan Dock**: tracks structured step progress directly above the composer.",
  steps: [
    {
      id: "step-1",
      kind: "tool",
      label: "Read src/design-system/primitives/SplitPane.tsx",
      status: "done",
      detail: { files: [{ path: "apps/desktop/src/design-system/primitives/SplitPane.tsx", added: 12, removed: 0 }] },
    },
    {
      id: "step-2",
      kind: "tool",
      label: "Run pnpm --filter @emberhut/desktop test",
      status: "running",
      detail: { command: "pnpm --filter @emberhut/desktop test", exit: 0 },
    },
  ],
  groups: [
    {
      id: "grp-read",
      kind: "read",
      summary: "Inspected 3 design-system files",
      status: "done",
      count: 3,
      files: [{ path: "SplitPane.tsx" }, { path: "Markdown.tsx" }, { path: "tokens.css" }],
    },
    {
      id: "grp-run",
      kind: "run",
      summary: "Running Vitest & Playwright checks",
      status: "running",
      count: 2,
    },
  ],
  subagents: [
    {
      id: "sub-1",
      role: "API Contract Verifier",
      model: "claude-sonnet-4-5",
      status: "done",
      currentStep: "Verified /api/messages/{id}/pin & BusySendMode schema",
      toolCount: 4,
      recentSteps: ["Checked openapi.json", "Verified PR #199 replyQuote", "Verified PR #200 pins"],
      startedAt: new Date(Date.now() - 25_000).toISOString(),
      finishedAt: new Date(Date.now() - 12_000).toISOString(),
    },
    {
      id: "sub-2",
      role: "Accessibility Contrast Auditor",
      model: "claude-sonnet-4-5",
      status: "running",
      currentStep: "Checking focus rings & Paper Light bubble contrast",
      toolCount: 2,
      recentSteps: ["Scanned custom properties", "Testing keyboard nav"],
      startedAt: new Date(Date.now() - 18_000).toISOString(),
    },
  ],
  plan: [
    { id: "p1", title: "Wire OpenAPI & SSE v3 client", status: "done" },
    { id: "p2", title: "Render Chronicle Spine & Plan Dock", status: "in_progress", activeLabel: "Checking subagent cards & pacing" },
    { id: "p3", title: "Verify quoting, pinning, and queue controls", status: "pending" },
  ],
};

/** `?demo=approval`: a pending approval that asks in the main room. */
export const PREVIEW_INLINE_APPROVAL: Approval = {
  id: 7101,
  agent: "ember",
  agentName: "Ember",
  kind: "post",
  target: "#design-review",
  summary: "Post the release notes to #design-review",
  text: "Shares the alpha 14 notes with the design channel; nothing else is sent.",
  payloadHash: "sha256:5a1c0b7e2f9d4c3a8b6e1f0d2c4b6a8e9f1d3c5b7a9e0f2d4c6b8a0e1f3d5c7b",
  approver: "owner",
  state: "pending",
  createdAt: "2026-12-03T06:40:00Z",
};

/** `?demo=approval`: the reply that asks for it, finished after 1m 4s of work. */
export const PREVIEW_RECAP_REPLY: ChatMsg = {
  id: 104,
  mine: false,
  time: "09:42",
  at: "2026-12-03T06:42:04Z",
  text: "# Alpha 14 release notes\n\nDone. The release notes are drafted and the changelog is grouped by area.\n\n## What changed\n\n- **Desktop**: Ask Home, the phase word and the inline cards.\n- **Mobile**: matching bubbles, recap and the Needs you card.\n\n### Next step\n\n> Nothing is posted until you approve it.\n\nPosting them needs your approval below.",
  trace: { steps: 5, files: 3, added: 96, removed: 14, commands: 2 },
};

/** `?demo=proposals` (dev builds only): a reply that offers work as cards to start or set aside. */
export const PREVIEW_PROPOSAL_REPLY: ChatMsg = {
  id: 105,
  mine: false,
  time: "09:43",
  at: "2026-12-03T06:43:00Z",
  text: "Two things would close this out. I can take either one in its own thread.",
  proposals: [
    {
      id: 1,
      kind: "task",
      title: "Tidy the alpha 14 release notes",
      summary: "Group the fixes by area.",
      scope: "Docs only · about 20 minutes",
      state: "proposed",
    },
    {
      id: 2,
      kind: "routine",
      title: "Weekly dependency check",
      summary: "Look over outdated crates.",
      scope: "Mondays at 9:00 · reports only",
      state: "proposed",
    },
  ],
};

/** `?demo=quick-replies` (dev builds only): an older answer whose chips stay hidden, then a question with one-tap answers. */
export const PREVIEW_QUICK_REPLIES: ChatMsg[] = [
  {
    id: 106,
    mine: false,
    time: "09:44",
    at: "2026-12-03T06:44:00Z",
    text: "The build is green. Want the changelog grouped by area?",
    suggestedReplies: [{ label: "Yes" }, { label: "No" }],
  },
  { id: 107, mine: true, time: "09:45", at: "2026-12-03T06:45:00Z", text: "Yes" },
  {
    id: 108,
    mine: false,
    time: "09:46",
    at: "2026-12-03T06:46:00Z",
    text: "Grouped. The fix for the sign-in loop is ready too. **Ship it in today's build?**",
    suggestedReplies: [
      { label: "Yes, ship it" },
      { label: "Not yet", message: "Not yet, hold it for the next build" },
      { label: "Show me the diff first" },
    ],
  },
];

/** `?demo=question`: a task that asks the owner to pick between options. */
export const PREVIEW_INLINE_QUESTION: WorkRow = {
  id: "task-7201",
  kind: "task",
  task: 7201,
  title: "Choose the composer placeholder",
  who: "Ember",
  state: "needs_you",
  ask: "Which placeholder should the Ask Home composer use?",
  options: ["Work on anything", "What's on your mind?", "Ask, plan or hand off a task"],
  need: "choose",
  asked: "2026-12-03T06:41:00Z",
};

export const PREVIEW_QUEUED: readonly QueuedMessage[] = [
  {
    id: 901,
    text: "Run a quick dark-mode contrast check on the queued tray and composer buttons.",
    fullText: "Run a quick dark-mode contrast check on the queued tray and composer buttons.",
    at: "2026-12-03T06:42:10Z",
  },
  {
    id: 902,
    text: "Open runtime-profile.html in the right-hand SplitPane afterward.",
    fullText: "Open runtime-profile.html in the right-hand SplitPane afterward.",
    at: "2026-12-03T06:42:28Z",
  },
];

export const PREVIEW_MODELS: EmberModel = {
  default: { provider: "claude", model: "claude-sonnet-4-5", account: "primary" },
  label: "Claude Sonnet 4.5",
  options: [
    { provider: "claude", model: "claude-opus-4-5", label: "Claude Opus 4.5", accounts: ["primary"], available: true },
    { provider: "claude", model: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", accounts: ["primary"], available: true },
    { provider: "gemini", model: "gemini-2.5-pro", label: "Gemini 2.5 Pro", accounts: ["acp"], available: false },
  ],
  rooms: PREVIEW_ROOMS.map((r) => ({
    room: r.id,
    name: r.name,
    own: r.id === 2 ? { provider: "claude", model: "claude-opus-4-5" } : null,
    current: { provider: "claude", model: r.id === 2 ? "claude-opus-4-5" : "claude-sonnet-4-5" },
    label: r.id === 2 ? "Claude Opus 4.5" : "Claude Sonnet 4.5",
  })),
};

export const PREVIEW_ROOM_TARGET: RoomTargetPage = {
  room: 1,
  target: "auto",
  current: { label: "Server (auto)", online: true, own: false, machine: null, folder: null },
  pinnable: true,
  huts: [
    { machine: "workstation-1", label: "Workstation", online: true, acp: false },
    { machine: "home-pc", label: "Home PC", online: true, acp: true },
    { machine: "build-box", label: "Build Box", online: false },
  ],
  unavailable: [
    {
      model: "gemini-2.5-pro",
      why: "Gemini isn't set up on Workstation yet",
      missingEngine: "acp",
      machine: "workstation-1",
      deviceLabel: "Workstation",
      canAutoSetup: true,
      fallbackMachine: "home-pc",
      fallbackLabel: "Home PC",
    },
  ],
};

export const PREVIEW_ROOM_ACCOUNT: RoomAccountPage = {
  room: 1,
  provider: "claude",
  own: null,
  defaultMode: "auto",
  defaultLabel: "Auto (Work)",
  current: {
    provider: "claude",
    mode: "auto",
    own: false,
    accountId: "primary",
    label: "Work Account",
    available: true,
    used5h: 34,
    used7d: 48,
    resets5h: new Date(Date.now() + 2 * 3600_000).toISOString(),
    resets7d: new Date(Date.now() + 4 * 86_400_000).toISOString(),
    providerInfo: {
      kind: "claude",
      label: "Claude Max",
      plan: "Max",
      status: "connected",
      supportsUsage: true,
    },
  },
  selectable: true,
  providerInfo: {
    kind: "claude",
    label: "Claude Max",
    plan: "Max",
    status: "connected",
    supportsUsage: true,
  },
  accounts: [
    {
      id: "primary",
      name: "Work Account",
      provider: "claude",
      scope: "any",
      loggedIn: true,
      used5h: 34,
      used7d: 48,
      best: true,
      availableOnTarget: true,
      places: ["Server", "Workstation"],
    },
    {
      id: "backup",
      name: "Research Account",
      provider: "claude",
      scope: "any",
      loggedIn: true,
      used5h: 79,
      used7d: 62,
      best: false,
      availableOnTarget: true,
      places: ["Server"],
    },
  ],
};

export function buildPreviewState(roomId = 1, demoMode: string | null = null): EmberhutState {
  const showLiveDemo = demoMode === "live" || demoMode === "queue";
  // `?demo=idle`: nothing of the assistant's is running, so the live pill stays away.
  const idle = demoMode === "idle";
  const baseChat =
    demoMode === "ask"
      ? []
      : [
          ...(PREVIEW_MESSAGES_BY_ROOM[roomId] ?? []),
          ...(demoMode === "approval" && roomId === 1 ? [PREVIEW_RECAP_REPLY] : []),
          ...(import.meta.env.DEV && demoMode === "proposals" && roomId === 1 ? [PREVIEW_PROPOSAL_REPLY] : []),
          ...(import.meta.env.DEV && demoMode === "quick-replies" && roomId === 1 ? PREVIEW_QUICK_REPLIES : []),
        ];
  return {
    on: true,
    busy: showLiveDemo,
    live: showLiveDemo ? PREVIEW_LIVE_TURN : null,
    unread: false,
    pending: 0,
    room: roomId,
    rooms: [...PREVIEW_ROOMS],
    chat: baseChat,
    earlier: roomId === 1,
    pinned: [...(PREVIEW_PINNED_BY_ROOM[roomId] ?? [])],
    queued: demoMode === "queue" ? [...PREVIEW_QUEUED] : [],
    busySendMode: "queue",
    showContextIndicator: true,
    roomContext: {
      usedTokens: 48_200,
      maxTokens: 200_000,
      percent: 24,
      inputTokens: 3_200,
      cacheReadTokens: 42_000,
      cacheWriteTokens: 3_000,
      model: roomId === 2 ? "claude-opus-4-5" : "claude-sonnet-4-5",
      estimated: false,
      updatedAt: "2026-12-03T06:38:00Z",
    },
    emberName: { name: "Ember", custom: false, at: null },
    emberModel: {
      provider: "claude",
      model: roomId === 2 ? "claude-opus-4-5" : "claude-sonnet-4-5",
      label: roomId === 2 ? "Claude Opus 4.5" : "Claude Sonnet 4.5",
      own: roomId === 2,
      available: true,
    },
    roomTarget: PREVIEW_ROOM_TARGET.current,
    roomAccount: PREVIEW_ROOM_ACCOUNT.current,
    roomNotifications: PREVIEW_ROOMS.find((r) => r.id === roomId)?.notifications ?? null,
    voice: true,
    needs: { total: 3, tasks: 2, sessions: 0, approvals: 1, later: 1 },
    ...(demoMode === "approval" ? { approvals: [PREVIEW_INLINE_APPROVAL] } : {}),
    ...(demoMode === "question" ? { working: [PREVIEW_INLINE_QUESTION] } : {}),
    projects: [...PREVIEW_EXTRA_PROJECTS],
    areas: [...PREVIEW_AREAS],
    todos: [...PREVIEW_TODOS],
    report: PREVIEW_REPORT,
    accounts: [...PREVIEW_ACCOUNTS],
    usage: [...PREVIEW_USAGE],
    auth: { mode: "report", bound: true, devices: [...PREVIEW_AUTH_DEVICES] },
    chrome: [...PREVIEW_CHROME],
    chromePairing: [...PREVIEW_CHROME_PAIRING],
    agents: PREVIEW_AGENTS.map((a) => ({
      id: a.id,
      name: a.name,
      principal: a.principal,
      room: a.room,
      enabled: a.enabled,
      pendingApprovals: a.pendingApprovals,
    })),
    nodeCard: PREVIEW_NODE_CARD,
    nodeLinks: [...PREVIEW_NODE_LINKS],
    browser: PREVIEW_BROWSER,
    watches: PREVIEW_SCHEDULED.items
      .filter((s) => s.watch)
      .map((s) => ({
        id: s.watch!,
        title: s.title,
        what: s.title,
        every: 900,
        until: s.nextAt ?? new Date().toISOString(),
        nextAt: s.nextAt ?? new Date().toISOString(),
        note: s.note ?? "",
        noteAt: s.noteAt,
      })),
    checkins: PREVIEW_SCHEDULED.items
      .filter((s) => s.checkin)
      .map((s) => ({
        at: s.checkin!,
        why: s.title,
      })),
    goals: [
      {
        id: 1,
        title: "Ship Electron Desktop",
        why: "Cross-platform speed and native design system",
        rank: 1,
        short: "Electron",
        week: { owner: 2, assistant: 9 },
      },
      {
        id: 2,
        title: "Design Craftsmanship",
        why: "Accessible, crisp, distraction-free workspace",
        rank: 2,
        short: "Design",
        week: { owner: 1, assistant: 5 },
      },
    ],
    issues: [
      {
        id: 204,
        key: "E-204",
        title: "Verify SSE v3 authoritative turn handoff",
        owner: "assistant",
        status: "working",
        project: "Desktop Shell",
        priority: 1,
        today: true,
        updated: "2026-12-03T06:35:00Z",
      },
      {
        id: 205,
        key: "E-205",
        title: "Review quoted-reply and message-queue UX polish",
        owner: "owner",
        status: "waiting",
        project: "Design System",
        priority: 1,
        today: true,
        action: "Confirm BusySendMode pill placement",
        updated: "2026-12-03T06:30:00Z",
      },
      ...previewPersonalTasks(),
      ...previewAgentThreads(new Date(), idle),
      ...(import.meta.env.DEV && demoMode === "sessions" ? [PREVIEW_SESSION_TASK] : []),
    ],
    sessions: [
      {
        id: "r-demo01",
        machine: "workstation-1",
        place: "Workstation",
        title: "Port flagship chat & SSE v3",
        project: "Desktop Shell",
        status: idle ? "idle" : "running",
        updatedAt: "2026-12-03T06:38:00Z",
        doing: "Testing quoting & message queue",
        account: "primary",
        accountName: "Work Account",
        cwd: "~/Documents/emberhut",
        branch: "feat/electron-desktop-phase2-chat",
        ask: null,
        last: "Passing 27/27 Phase 1 checks",
        statusLine: "Running Vitest",
        since: new Date(Date.now() - 37 * 60_000).toISOString(),
        direct: false,
        model: "claude-sonnet-4-5",
        effort: "high",
        question: null,
        tasks: [204],
        room: 1,
      },
      ...(import.meta.env.DEV && demoMode === "sessions" ? previewDeviceSessions() : []),
    ],
  };
}

/** `?demo=sessions` (dev builds only): an agent task a coding session on the workstation works on. */
const PREVIEW_SESSION_TASK: Issue = {
  id: 306,
  key: "E-306",
  title: "Audit dark-mode contrast",
  owner: "assistant",
  status: "working",
  section: "running",
  priority: 1,
  today: false,
  pid: 11,
  project: "Design System",
  updated: new Date(Date.now() - 60_000).toISOString(),
  live: {
    state: "running",
    alarm: false,
    since: new Date(Date.now() - 9 * 60_000).toISOString(),
    run: { machine: "workstation-1", place: "Workstation", thread: "r-demo03", title: null, worker: false, session: "r-demo03" },
  },
  plan: { done: 2, total: 5, current: { id: 3, title: "Check text on raised surfaces", state: "doing" } },
};

/**
 * `?demo=sessions` (dev builds only): beside the worker in Design System, the coding session working on E-306 (shown once,
 * as that task) and the person's own session in the same room.
 */
function previewDeviceSessions(): RunnerSession[] {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const base = {
    project: "Design System",
    account: "primary",
    accountName: "Work Account",
    ask: null,
    last: null,
    statusLine: null,
    model: "claude-sonnet-4-5",
    effort: "high",
    question: null,
    branch: null,
  };
  return [
    {
      ...base,
      id: "r-demo03",
      machine: "workstation-1",
      place: "Workstation",
      title: "Audit dark-mode contrast",
      status: "running",
      updatedAt: ago(1),
      doing: "Running: pnpm test contrast",
      cwd: "~/Documents/emberhut",
      since: ago(9),
      direct: false,
      tasks: [306],
      room: 1,
    },
    {
      ...base,
      id: "r-demo02",
      machine: "macbook",
      place: "MacBook Pro",
      title: "Try a softer focus ring",
      status: "running",
      updatedAt: ago(3),
      doing: "Editing tokens.css",
      cwd: "~/code/emberhut",
      since: ago(5),
      direct: true,
      tasks: [],
      room: 3,
    },
  ];
}

/** `?demo=focus`: the built-in Focus plugin, enabled, so the chat's Focus rail can open in Preview Mode. */
export const PREVIEW_FOCUS_PLUGIN: PluginDescriptor = {
  id: "focus",
  name: "Focus",
  version: "1.0.0",
  description: "A stack of what you are focused on, beside the chat.",
  source: "builtin",
  enabled: true,
  defaultEnabled: true,
  capabilities: [],
  hooks: [],
  migrations: [],
  uiSlots: [
    { slot: "chat.rightRail", slotId: "focus-stack-rail", title: "Focus Stack", priority: 10 },
    { slot: "settings.panel", slotId: "focus-settings", title: "Focus", priority: 10 },
  ],
  health: { status: "healthy", consecutiveFailures: 0, totalFailures: 0 },
};

const hue = (n: number): string => ROOM_ICON_PALETTE[n]?.deep ?? "";

/** Preview Mode: a mix of providers on two devices and the server. */
export function previewProvidersPage(now = Date.now()): ProvidersPage {
  const health = {
    installed: true,
    version: "2.1.341",
    auth: "authenticated",
    authDetail: "max",
    checkedAt: new Date(now - 120_000).toISOString(),
  };
  const at = (device: string, id: string, label: string, initials: string, more: Partial<ProviderInstance> = {}): ProviderInstance => ({
    id,
    driver: "claude",
    device,
    label,
    initials,
    enabled: true,
    order: 1,
    health,
    source: "runner",
    ...more,
  });
  return {
    descriptors: [{ driver: "acp", label: "ACP", multiInstance: false, modelPrefixes: ["gemini"] }],
    instances: [
      at("server", "backup", "Server Claude", "SC", { source: "server" }),
      at("Home (PC)", "primary", "Personal Claude", "PC", { accent: hue(5) }),
      at("Home (PC)", "team-max", "Team Max", "TM", { accent: hue(1), order: 2, groups: ["client"], groupsOnly: true }),
      at("Home (PC)", "team-max-4", "Team Max 4", "TM", { accent: hue(7), order: 3, groups: ["client"], enabled: false }),
      at("Home (PC)", "acp", "Gemini (agy)", "GA", {
        driver: "acp",
        accent: hue(4),
        order: null,
        health: { ...health, version: "agy 1.5.22", authDetail: "oauth-personal" },
      }),
      at("MacBook", "laptop", "Laptop Claude", "LC", {
        health: { ...health, auth: "unauthenticated", authDetail: "Run claude auth login", error: "claude auth status: not logged in" },
      }),
    ],
    unreachable: ["Build box"],
  };
}

import type {
  Agent,
  AgentProvider,
  Approver,
  AreaTree,
  AuthDevice,
  BrowserInfo,
  CalendarPage,
  ChatFile,
  ChromePairing,
  ChromeProfile,
  ClaudeAccount,
  DarkRoom,
  EnvironmentsPage,
  FactsPage,
  JobsPage,
  MachinesPage,
  NodeCard,
  NodeLink,
  Note,
  PartiesPage,
  PartyMessage,
  Policy,
  Project,
  Report,
  RunnerRow,
  ScheduledPage,
  SetupPage,
  SwitchPage,
  Todo,
  TrustedRequester,
  UsageRow,
  WhatsAppState,
} from "@/api/types.ts";

function localIsoDay(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function localTimeIso(offsetDays: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export const PREVIEW_EXTRA_PROJECTS: readonly Project[] = [
  {
    id: 10,
    name: "Desktop Shell",
    goal: 1,
    priority: 1,
    kind: "deliverable",
    deadline: localIsoDay(5),
    hard: true,
    status: "active",
    open: 4,
    doneWeek: 7,
    health: "on_track",
    hoursLeft: 6,
  },
  {
    id: 11,
    name: "Design System",
    goal: 2,
    priority: 2,
    kind: "ongoing",
    deadline: null,
    hard: false,
    status: "active",
    open: 2,
    doneWeek: 5,
    health: "on_track",
    hoursLeft: 3,
  },
  {
    id: 12,
    name: "Local Hut Runtime",
    goal: 1,
    priority: 2,
    kind: "deliverable",
    deadline: localIsoDay(9),
    hard: false,
    status: "active",
    open: 3,
    doneWeek: 3,
    health: "at_risk",
    hoursLeft: 8,
  },
  {
    id: 13,
    name: "Release Pipeline",
    goal: 2,
    priority: 3,
    kind: "deliverable",
    deadline: localIsoDay(2),
    hard: true,
    status: "paused",
    pausedUntil: localIsoDay(3),
    open: 2,
    doneWeek: 1,
    health: "late",
    hoursLeft: 4,
  },
];

export const PREVIEW_AREAS: readonly AreaTree[] = [
  {
    id: 101,
    pid: 10,
    name: "Renderer & Routing",
    status: "active",
    goal: "Complete single-window navigation and screen parity",
    about: "Covers router tables, split panes, keyboard bindings, and deep links.",
    state: "working",
    counts: { done: 5, working: 2, needsYou: 1, notStarted: 1 },
    questions: [],
    findings: {
      total: 4,
      landed: 1,
      partly: 1,
      notLanded: 1,
      superseded: 0,
      unchecked: 1,
      unlanded: [
        {
          id: 301,
          title: "Forward deep-link query draft before workspace mounts",
          landed: "not_landed",
          scan: 910,
          scanTitle: "Deep-link audit",
          fixedBy: 205,
          fixedByTitle: "Handle startup deep link buffer",
          fixedByStatus: "waiting",
        },
        {
          id: 302,
          title: "Clamp split pane width after rapid display DPI switch",
          landed: "partly",
          scan: 910,
          scanTitle: "Deep-link audit",
          fixedBy: 204,
          fixedByTitle: "Verify resize observer clamp",
          fixedByStatus: "working",
        },
        {
          id: 303,
          title: "Verify zero console warnings under strict CSP headers",
          landed: "unchecked",
          scan: 911,
          scanTitle: "CSP verification",
        },
      ],
    },
    tree: [
      {
        id: 204,
        title: "Wire calendar, diary, and file viewer routes",
        owner: "assistant",
        status: "working",
        state: "working",
        findings: { total: 1, open: 1 },
        kids: [
          { id: 2041, title: "Port DST-safe week grid placement", owner: "assistant", status: "done", state: "done", kids: [] },
          {
            id: 2042,
            title: "Verify keyboard navigation across panels",
            owner: "assistant",
            status: "working",
            state: "working",
            kids: [],
          },
        ],
      },
      {
        id: 205,
        title: "Confirm BusySendMode pill placement",
        owner: "owner",
        status: "waiting",
        state: "needs_you",
        action: "Pick bottom-right pill vs inline dropdown",
        due: localIsoDay(1),
        kids: [],
      },
      {
        id: 206,
        title: "Document emberhut:// link routing",
        owner: "assistant",
        status: "todo",
        state: "not_started",
        due: localIsoDay(4),
        kids: [],
      },
    ],
  },
  {
    id: 102,
    pid: 10,
    name: "Native Chrome & IPC",
    status: "active",
    about: "Preload bridge, safeStorage credential vault, and native menus.",
    state: "done",
    counts: { done: 4, working: 0, needsYou: 0, notStarted: 0 },
    questions: [],
    findings: { total: 0, landed: 0, partly: 0, notLanded: 0, superseded: 0, unchecked: 0, unlanded: [] },
    tree: [
      {
        id: 207,
        title: "Register emberhut:// protocol handler in Electron main",
        owner: "assistant",
        status: "done",
        state: "done",
        doneAt: localTimeIso(-1, 14, 20),
        kids: [],
      },
    ],
  },
  {
    id: 103,
    pid: 11,
    name: "Token & Theme Parity",
    status: "active",
    about: "Ensure Paper Dark, Paper Light, and Blue stay strictly token-driven.",
    state: "working",
    counts: { done: 3, working: 1, needsYou: 0, notStarted: 1 },
    questions: [],
    findings: { total: 0, landed: 0, partly: 0, notLanded: 0, superseded: 0, unchecked: 0, unlanded: [] },
    tree: [
      {
        id: 208,
        title: "Audit custom accent contrast adjustment",
        owner: "assistant",
        status: "working",
        state: "working",
        kids: [],
      },
    ],
  },
  {
    id: 104,
    pid: 12,
    name: "Sidecar Health & Logs",
    status: "paused",
    about: "Keep-lit service descriptors and log streaming.",
    state: "not_started",
    counts: { done: 1, working: 0, needsYou: 0, notStarted: 2 },
    questions: [],
    findings: { total: 0, landed: 0, partly: 0, notLanded: 0, superseded: 0, unchecked: 0, unlanded: [] },
    tree: [],
  },
];

export const PREVIEW_TODOS: readonly Todo[] = [
  { id: 401, goal: 1, text: "Review desktop screen parity checklist", who: "owner", today: true, done: null },
  { id: 402, goal: 1, text: "Verify headless Playwright dark & light screenshots", who: "assistant", today: true, done: null },
  { id: 403, goal: 1, text: "Land Phase 2 workspace shell & flagship chat", who: "assistant", today: false, done: localTimeIso(-1, 16, 0) },
  { id: 404, goal: 1, text: "Sign off on ADR 0040 architecture", who: "owner", today: false, done: localTimeIso(-2, 11, 30) },
  { id: 405, goal: 2, text: "Approve Paper Dark token contrast curves", who: "owner", today: true, done: null },
  {
    id: 406,
    goal: 2,
    text: "Eliminate hardcoded hex colors across feature views",
    who: "assistant",
    today: true,
    done: localTimeIso(0, 9, 45),
  },
];

export const PREVIEW_REPORT: Report = {
  concern: {
    title: "Deliver fast, reliable cross-platform desktop parity",
    why: "Keep one unified local-first workspace that works identically across macOS, Windows, and Linux.",
  },
  weeks: [9, 12, 11, 15, 14, 18, 16, 21],
  weekStarts: [
    localIsoDay(-49),
    localIsoDay(-42),
    localIsoDay(-35),
    localIsoDay(-28),
    localIsoDay(-21),
    localIsoDay(-14),
    localIsoDay(-7),
    localIsoDay(0),
  ],
  since: localIsoDay(-56),
  goals: [
    {
      id: 1,
      title: "Ship Electron Desktop",
      short: "Electron",
      done: 11,
      projects: [
        { id: 10, name: "Desktop Shell", doneWeek: 7, open: 4, health: "on_track" },
        { id: 12, name: "Local Hut Runtime", doneWeek: 3, open: 3, health: "at_risk" },
      ],
    },
    {
      id: 2,
      title: "Design Craftsmanship",
      short: "Design",
      done: 6,
      projects: [
        { id: 11, name: "Design System", doneWeek: 5, open: 2, health: "on_track" },
        { id: 13, name: "Release Pipeline", doneWeek: 1, open: 2, health: "late" },
      ],
    },
  ],
  done: [
    { id: 207, title: "Register emberhut:// protocol handler in Electron main", owner: "assistant", project: "Desktop Shell" },
    { id: 2041, title: "Port DST-safe week grid placement", owner: "assistant", project: "Desktop Shell" },
    { id: 406, title: "Eliminate hardcoded hex colors across feature views", owner: "assistant", project: "Design System" },
    { id: 404, title: "Sign off on ADR 0040 architecture", owner: "owner", project: "Desktop Shell" },
  ],
};

export const PREVIEW_ACCOUNTS: readonly ClaudeAccount[] = [
  {
    id: "primary",
    name: "Work Account",
    email: "work@example.com",
    loggedIn: true,
    used5h: 34,
    used7d: 48,
    resets5h: new Date(Date.now() + 2 * 3_600_000).toISOString(),
    resets7d: new Date(Date.now() + 4 * 86_400_000).toISOString(),
    machine: "workstation-1",
    scope: "any",
    enabled: true,
    checked: new Date(Date.now() - 120_000).toISOString(),
  },
  {
    id: "backup",
    name: "Research Account",
    email: "research@example.com",
    loggedIn: true,
    used5h: 79,
    used7d: 62,
    resets5h: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    resets7d: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    machine: "workstation-1",
    scope: "any",
    enabled: true,
    checked: new Date(Date.now() - 120_000).toISOString(),
  },
  {
    id: "laptop-acct",
    name: "Mobile Runner",
    email: "mobile@example.com",
    loggedIn: true,
    used5h: 18,
    used7d: 25,
    machine: "laptop-air",
    scope: "tasks",
    enabled: true,
    checked: new Date(Date.now() - 600_000).toISOString(),
  },
];

export const PREVIEW_USAGE: readonly UsageRow[] = [
  {
    id: "primary",
    name: "Work Account",
    scope: "any",
    loggedIn: true,
    used5h: 34,
    resets5h: new Date(Date.now() + 2 * 3_600_000).toISOString(),
    used7d: 48,
    resets7d: new Date(Date.now() + 4 * 86_400_000).toISOString(),
    places: ["Workstation", "Server"],
    best: true,
  },
  {
    id: "backup",
    name: "Research Account",
    scope: "any",
    loggedIn: true,
    used5h: 79,
    resets5h: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    used7d: 62,
    resets7d: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    places: ["Workstation"],
    best: false,
  },
];

export const PREVIEW_AUTH_DEVICES: readonly AuthDevice[] = [
  {
    id: 1,
    name: "Emberhut Desktop (Electron)",
    model: "desktop",
    created: localTimeIso(-14, 9, 0),
    lastSeen: new Date(Date.now() - 30_000).toISOString(),
  },
  {
    id: 2,
    name: "Pocket Companion",
    model: "mobile",
    created: localTimeIso(-9, 15, 30),
    lastSeen: new Date(Date.now() - 3_600_000).toISOString(),
  },
];

function buildMachineHistory(): MachinesPage["machines"][number]["history"] {
  const pts: MachinesPage["machines"][number]["history"] = [];
  const now = Date.now();
  for (let i = 24; i >= 0; i -= 1) {
    pts.push({
      at: new Date(now - i * 3_600_000).toISOString(),
      cpu: 0.24 + ((i * 7) % 5) * 0.08,
      load: 3.1 + ((i * 3) % 6) * 0.6,
      memAvail: (22 + ((i * 5) % 8)) * 1024 * 1024 * 1024,
      gpu: 0.12 + ((i * 2) % 4) * 0.09,
      vram: 6.5 * 1024 * 1024 * 1024,
      diskFree: 412 * 1024 * 1024 * 1024,
    });
  }
  return pts;
}

export const PREVIEW_MACHINES: MachinesPage = {
  at: new Date().toISOString(),
  thresholds: {
    minAvailableGb: 4,
    minFreeDiskGb: 15,
    maxLoadPerCore: 1.5,
    alertDiskGb: 10,
    warnDiskPct: 88,
    minCapRoomGb: 2,
    staleSeconds: 90,
    offlineSeconds: 300,
  },
  machines: [
    {
      id: "workstation-1",
      name: "Workstation",
      host: "workstation.local",
      platform: "linux",
      state: "ok",
      status: "Ready for sessions and builds",
      seen: new Date(Date.now() - 12_000).toISOString(),
      age: 12,
      placeable: true,
      skipWhy: null,
      warnings: [],
      cpu: { cores: 16, load1: 4.2, load5: 3.8, load15: 3.4, usage: 0.29 },
      memory: {
        total: 64 * 1024 * 1024 * 1024,
        available: 28 * 1024 * 1024 * 1024,
        used: 36 * 1024 * 1024 * 1024,
        swapTotal: 8 * 1024 * 1024 * 1024,
        swapUsed: 0.4 * 1024 * 1024 * 1024,
        pressure: "normal",
      },
      gpus: [
        {
          index: 0,
          name: "NVIDIA GeForce RTX 4090",
          util: 0.22,
          memUsed: 6.4 * 1024 * 1024 * 1024,
          memTotal: 24 * 1024 * 1024 * 1024,
          temp: 54,
          power: 118,
          procs: [
            { pid: 4102, name: "ollama-runner", mem: 4.8 * 1024 * 1024 * 1024, unit: "ollama.service", user: "runner" },
            { pid: 4290, name: "headless-chromium", mem: 1.1 * 1024 * 1024 * 1024, unit: "browser.service", user: "runner" },
          ],
        },
      ],
      disks: [
        { path: "/", total: 1000 * 1024 * 1024 * 1024, free: 412 * 1024 * 1024 * 1024 },
        { path: "/data", total: 2000 * 1024 * 1024 * 1024, free: 1320 * 1024 * 1024 * 1024 },
      ],
      battery: null,
      runner: {
        sessions: 2,
        queued: 1,
        open: 3,
        claude: 4,
        claudeRss: 980 * 1024 * 1024,
        rss: 1.4 * 1024 * 1024 * 1024,
        cap: {
          name: "emberhut-runner.slice",
          used: 1.4 * 1024 * 1024 * 1024,
          high: 12 * 1024 * 1024 * 1024,
          max: 16 * 1024 * 1024 * 1024,
          by: "systemd",
        },
      },
      sessions: [
        {
          id: "r-demo01",
          title: "Port desktop views & design system",
          status: "running",
          running: true,
          doing: "Verifying theme token contrast",
          account: "primary",
          accountName: "Work Account",
          used5h: 34,
          used7d: 48,
          limitedUntil: null,
        },
      ],
      history: buildMachineHistory(),
    },
    {
      id: "laptop-air",
      name: "Field Laptop",
      host: "laptop.local",
      platform: "darwin",
      state: "warn",
      status: "Low disk threshold approaching",
      seen: new Date(Date.now() - 45_000).toISOString(),
      age: 45,
      placeable: true,
      skipWhy: null,
      warnings: [{ level: "warn", text: "Root disk is 89% full (42 GB free)" }],
      cpu: { cores: 10, load1: 2.1, load5: 2.4, load15: 2.0, usage: 0.21 },
      memory: {
        total: 24 * 1024 * 1024 * 1024,
        available: 8 * 1024 * 1024 * 1024,
        used: 16 * 1024 * 1024 * 1024,
        swapTotal: 2 * 1024 * 1024 * 1024,
        swapUsed: 0.2 * 1024 * 1024 * 1024,
        pressure: "warn",
      },
      gpus: [
        {
          index: 0,
          name: "Apple M3 Integrated",
          util: 0.08,
          memUsed: 3.2 * 1024 * 1024 * 1024,
          memTotal: 16 * 1024 * 1024 * 1024,
          temp: null,
          power: null,
          cores: 10,
          shared: true,
          procs: [],
        },
      ],
      disks: [{ path: "/System/Volumes/Data", total: 512 * 1024 * 1024 * 1024, free: 42 * 1024 * 1024 * 1024 }],
      battery: { percent: 74, plugged: false, state: "discharging", minutesLeft: 310 },
      runner: {
        sessions: 0,
        queued: 0,
        open: 1,
        claude: 1,
        claudeRss: 240 * 1024 * 1024,
        rss: 310 * 1024 * 1024,
        cap: null,
      },
      sessions: [],
      history: buildMachineHistory(),
    },
    {
      id: "build-box",
      name: "Archive Node",
      host: "archive.internal",
      platform: "linux",
      state: "offline",
      status: "Asleep",
      seen: new Date(Date.now() - 4 * 3_600_000).toISOString(),
      age: 4 * 3600,
      placeable: false,
      skipWhy: "No heartbeat for 4 hours",
      warnings: [{ level: "low", text: "Offline" }],
      cpu: { cores: 8, load1: 0.4, load5: 0.5, load15: 0.6, usage: 0.05 },
      memory: {
        total: 32 * 1024 * 1024 * 1024,
        available: 26 * 1024 * 1024 * 1024,
        used: 6 * 1024 * 1024 * 1024,
        swapTotal: 0,
        swapUsed: 0,
        pressure: "normal",
      },
      gpus: [],
      disks: [{ path: "/", total: 500 * 1024 * 1024 * 1024, free: 380 * 1024 * 1024 * 1024 }],
      battery: null,
      runner: { sessions: 0, queued: 0, open: 0, claude: 0, claudeRss: 0, rss: 120 * 1024 * 1024, cap: null },
      sessions: [],
      history: [],
    },
  ],
};

export const PREVIEW_RUNNERS: readonly RunnerRow[] = [
  { name: "workstation-1", place: "Workstation", platform: "linux", version: "0.1.0", connected: true, lastSeen: new Date().toISOString() },
  { name: "laptop-air", place: "Field Laptop", platform: "darwin", version: "0.1.0", connected: true, lastSeen: new Date().toISOString() },
];

export const PREVIEW_JOBS: JobsPage = {
  at: new Date().toISOString(),
  mac: { ok: true, online: true, error: null },
  jobs: [
    {
      id: "unit:vite-dev",
      machine: "workstation-1",
      place: "Linux PC",
      kind: "worker",
      name: "electron-preview.service",
      title: "Preview server & Playwright check",
      what: "Worker",
      task: { id: 204, title: "Verify SSE v3 authoritative turn handoff", status: "working" },
      tasks: [204],
      linked: "worker",
      state: "running",
      since: new Date(Date.now() - 42 * 60_000).toISOString(),
      cpu: 18.4,
      cpuTime: 145,
      memory: 640 * 1024 * 1024,
      last: { text: "Running component tests across 4 feature suites", at: new Date(Date.now() - 25_000).toISOString(), from: "log" },
      file: { text: "apps/desktop/src/features/huts/HutsPage.tsx", at: new Date(Date.now() - 15_000).toISOString(), from: "file" },
      active: new Date(Date.now() - 15_000).toISOString(),
      cwd: "~/Documents/emberhut/apps/desktop",
      command: "pnpm --filter @emberhut/desktop run check",
      ports: [5173, 18990],
      stop: true,
      clear: false,
    },
    {
      id: "unit:nightly-sync",
      machine: "workstation-1",
      place: "Linux PC",
      kind: "launchd",
      name: "emberhut-nightly-index.service",
      title: "Nightly workspace symbol index",
      what: "Timer unit",
      task: null,
      tasks: [],
      state: "failed",
      since: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      ended: new Date(Date.now() - 178 * 60_000).toISOString(),
      exit: "exit-code (exit 1)",
      cpu: 0,
      cpuTime: 19,
      memory: 180 * 1024 * 1024,
      last: { text: "Timed out waiting for lock file release", at: new Date(Date.now() - 178 * 60_000).toISOString(), from: "log" },
      active: new Date(Date.now() - 178 * 60_000).toISOString(),
      cwd: "~/Documents/emberhut",
      command: "emberhut-server index --incremental",
      ports: [],
      stop: false,
      clear: true,
    },
    {
      id: "session:r-demo01",
      machine: "workstation-1",
      place: "Linux PC",
      kind: "session",
      name: "runner-r-demo01",
      title: "Port desktop views & settings",
      what: "Runner session",
      task: 204,
      key: "E-204",
      taskTitle: "Verify SSE v3 authoritative turn handoff",
      state: "running",
      since: new Date(Date.now() - 18 * 60_000).toISOString(),
      cpu: 12.1,
      cpuTime: 94,
      memory: 420 * 1024 * 1024,
      last: { text: "Writing Playwright screenshot checks", at: new Date(Date.now() - 10_000).toISOString(), from: "claude" },
      active: new Date(Date.now() - 10_000).toISOString(),
      cwd: "~/Documents/emberhut",
      command: "claude --session r-demo01",
      ports: [],
      stop: true,
      clear: false,
    },
    {
      id: "service:hut",
      machine: "workstation-1",
      place: "Linux PC",
      kind: "server",
      name: "emberhut-hut.service",
      title: "Local Emberhut HTTP & SSE server",
      what: "Server",
      task: null,
      tasks: [],
      state: "running",
      since: new Date(Date.now() - 8 * 3_600_000).toISOString(),
      cpu: 1.8,
      cpuTime: 320,
      memory: 112 * 1024 * 1024,
      active: new Date(Date.now() - 5_000).toISOString(),
      cwd: "~/.local/share/emberhut/hut",
      command: "emberhut-server serve --listen 127.0.0.1:18990",
      ports: [18990],
      stop: false,
      clear: false,
    },
  ],
};

export const PREVIEW_ENVIRONMENTS: EnvironmentsPage = {
  at: new Date().toISOString(),
  summary: { ok: 4, warn: 1, down: 0 },
  groups: [
    {
      id: "connections",
      title: "Data sources",
      items: [
        {
          id: "calendar",
          group: "connections",
          name: "Calendar",
          icon: "calendar",
          tint: "blue",
          state: "ok",
          status: "Synced 2m ago",
          detail: "3 calendars connected (Work, Personal, Focus)",
          facts: [
            { label: "Calendars", value: "3 active" },
            { label: "Window", value: "14 days back · 60 days ahead" },
          ],
          lists: [
            {
              title: "Included",
              items: [
                { name: "Work", state: "ok" },
                { name: "Focus", state: "ok" },
              ],
            },
          ],
          actions: [{ id: "check", label: "Check now" }],
        },
        {
          id: "gmail",
          group: "connections",
          name: "Mail",
          icon: "envelope",
          tint: "orange",
          state: "ok",
          status: "Connected",
          detail: "Read-only triage & draft assist enabled",
          facts: [{ label: "Account", value: "workspace@example.com" }],
          lists: [],
          actions: [
            { id: "check", label: "Check now" },
            { id: "unlink", label: "Unlink" },
          ],
        },
        {
          id: "slack",
          group: "connections",
          name: "Slack",
          icon: "number",
          tint: "purple",
          state: "warn",
          status: "Rate limit cooldown",
          detail: "Socket mode reconnects automatically",
          hint: "Mention wakeups remain active while non-urgent channel polls pause briefly.",
          facts: [{ label: "Workspace", value: "Engineering HQ" }],
          lists: [],
          actions: [
            { id: "check", label: "Check now" },
            { id: "repair", label: "Reconnect" },
          ],
        },
      ],
    },
    {
      id: "runners",
      title: "Where your ember works",
      items: [
        {
          id: "runner-hub",
          group: "runners",
          name: "Runner Fleet",
          icon: "server.rack",
          tint: "green",
          state: "ok",
          status: "2 online · 1 asleep",
          detail: "Workstation and Field Laptop ready",
          facts: [{ label: "Primary", value: "workstation-1" }],
          lists: [
            {
              title: "Huts",
              items: [
                { name: "Workstation", value: "Online", state: "ok" },
                { name: "Field Laptop", value: "Online", state: "warn" },
              ],
            },
          ],
          actions: [{ id: "check", label: "Probe runners" }],
        },
        {
          id: "browser",
          group: "browser",
          name: "Remote Browser",
          icon: "globe",
          tint: "teal",
          state: "ok",
          status: "Selkies ready",
          detail: "Sandboxed Chromium session on Workstation",
          facts: [{ label: "Driver", value: "Agent" }],
          lists: [],
          actions: [{ id: "check", label: "Check browser" }],
        },
      ],
    },
  ],
};

export const PREVIEW_SCHEDULED: ScheduledPage = {
  items: [
    {
      id: "watch:12",
      kind: "watch",
      title: "Watch CI train & desktop bundle checks",
      nextAt: new Date(Date.now() + 24 * 60_000).toISOString(),
      repeat: "every 15m",
      room: 2,
      note: "All unit suites passing on latest commit; monitoring Electron packaging check.",
      noteAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      tasks: [{ id: 204, key: "E-204", title: "Verify SSE v3 authoritative turn handoff" }],
      watch: 12,
      checkin: null,
    },
    {
      id: "checkin:1",
      kind: "checkin",
      title: "Check Playwright contrast audit & screenshot diffs",
      nextAt: new Date(Date.now() + 2.5 * 3_600_000).toISOString(),
      repeat: "once",
      room: 1,
      note: "Verify Paper Dark and Paper Light card borders.",
      tasks: [{ id: 205, key: "E-205", title: "Review quoted-reply and message-queue UX polish" }],
      watch: null,
      checkin: new Date(Date.now() + 2.5 * 3_600_000).toISOString(),
    },
    {
      id: "routine:morning",
      kind: "routine",
      title: "Morning priority digest & deadline scan",
      nextAt: localTimeIso(1, 8, 30),
      repeat: "weekdays at 8:30 AM",
      room: 1,
      note: "Quiet hours respected from 22:30 to 07:30 local time.",
      tasks: [],
      watch: null,
      checkin: null,
    },
    {
      id: "prep:design",
      kind: "prep",
      title: "Prepare notes for Design System Review",
      nextAt: localTimeIso(2, 10, 0),
      repeat: "before calendar meetings",
      room: 3,
      note: "Summarizes open findings and token coverage.",
      tasks: [{ id: 208, key: "E-208", title: "Audit custom accent contrast adjustment" }],
      watch: null,
      checkin: null,
    },
  ],
};

export const PREVIEW_CALENDAR: CalendarPage = {
  from: localIsoDay(-3),
  to: localIsoDay(7),
  at: new Date().toISOString(),
  note: null,
  events: [
    {
      id: "evt-allday",
      title: "Desktop Parity Freeze Window",
      start: localTimeIso(0, 0, 0),
      end: localTimeIso(1, 0, 0),
      allDay: true,
      calendar: "Work",
      location: null,
      notes: "Freeze non-critical refactors ahead of QA review.",
      people: 4,
      day: localIsoDay(0),
      kind: "event",
    },
    {
      id: "evt-standup",
      title: "Architecture & Parity Sync",
      start: localTimeIso(0, 9, 30),
      end: localTimeIso(0, 10, 30),
      allDay: false,
      calendar: "Work",
      location: "Studio Room B",
      notes: "Review Phase 4 route bindings, Playwright matrix, and Electron packaging checks.",
      people: 5,
      day: localIsoDay(0),
      kind: "meeting",
    },
    {
      id: "evt-conflict",
      title: "Design Critique (Overlapping)",
      start: localTimeIso(0, 10, 0),
      end: localTimeIso(0, 11, 15),
      allDay: false,
      calendar: "Design",
      location: "Figma Live",
      notes: "Inspect Paper Light vs Paper Dark contrast on Calendar & Huts cards.",
      people: 3,
      day: localIsoDay(0),
      kind: "meeting",
    },
    {
      id: "evt-focus",
      title: "Deep Focus: Settings & File Viewer",
      start: localTimeIso(0, 13, 30),
      end: localTimeIso(0, 15, 30),
      allDay: false,
      calendar: "Focus",
      location: null,
      notes: "Zero meetings block.",
      people: 1,
      day: localIsoDay(0),
      kind: "focus",
    },
    {
      id: "evt-tomorrow",
      title: "Local Hut Sidecar Walkthrough",
      start: localTimeIso(1, 11, 0),
      end: localTimeIso(1, 12, 0),
      allDay: false,
      calendar: "Work",
      location: "Huddle Link",
      notes: "Walk through Keep Lit autostart and log viewer.",
      people: 3,
      day: localIsoDay(1),
      kind: "meeting",
    },
  ],
  items: [
    {
      kind: "decide",
      day: localIsoDay(0),
      task: 205,
      key: "E-205",
      project: 10,
      title: "BusySendMode pill placement",
      hard: false,
      status: "waiting",
      action: "Pick composer pill layout",
    },
    {
      kind: "today",
      day: localIsoDay(0),
      task: 204,
      key: "E-204",
      project: 10,
      title: "Finish Playwright contrast verification",
      hard: false,
      status: "working",
    },
    {
      kind: "deadline",
      day: localIsoDay(1),
      task: 206,
      key: "E-206",
      project: 10,
      title: "Document deep links",
      hard: true,
      status: "todo",
    },
    {
      kind: "deadline",
      day: localIsoDay(2),
      task: null,
      key: null,
      project: 13,
      title: "Release Pipeline",
      hard: true,
      count: 2,
    },
  ],
};

export const PREVIEW_NOTES: readonly Note[] = [
  {
    uid: "note-today-1",
    who: "owner",
    day: localIsoDay(0),
    at: localTimeIso(0, 8, 45),
    text: "Keep Dark Room always dark via token map override so switching Paper Light in Settings never blinds off-the-record sessions.",
    created: localTimeIso(0, 8, 45),
    updated: localTimeIso(0, 8, 45),
  },
  {
    uid: "note-today-2",
    who: "owner",
    day: localIsoDay(0),
    at: localTimeIso(0, 10, 15),
    text: "Check DST wall-clock placement in calendarLayout.ts — 10:00 events must align to row 10 even across 23h/25h transitions.",
    created: localTimeIso(0, 10, 15),
    updated: localTimeIso(0, 10, 15),
  },
  {
    uid: "assistant-today",
    who: "assistant",
    day: localIsoDay(0),
    at: localTimeIso(0, 12, 0),
    text: "Steady momentum today: 4 steps closed across Desktop Shell and Design System, and the 8-week cadence reached 21 completed items.",
    created: localTimeIso(0, 12, 0),
    updated: localTimeIso(0, 12, 0),
  },
  {
    uid: "note-yesterday-1",
    who: "owner",
    day: localIsoDay(-1),
    at: localTimeIso(-1, 17, 20),
    text: "Verify executable blocklist in File Viewer before merging — .command, .sh, .exe, and .app should reveal in folder rather than launching.",
    created: localTimeIso(-1, 17, 20),
    updated: localTimeIso(-1, 17, 20),
  },
];

export const PREVIEW_PARTIES: PartiesPage = {
  defaults: { maxTurns: 12, maxTokens: 150_000, model: "claude-opus-4-5" },
  models: [
    { id: "claude-opus-4-5", name: "Claude Opus 4.5", in: 5, out: 25, note: "Deep architectural synthesis" },
    { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", in: 3, out: 15, note: "Fast balanced reasoning" },
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", in: 1.25, out: 10, note: "Large context critic" },
  ],
  presets: [
    {
      id: "optimist",
      name: "Optimist",
      role: "Finds the highest-leverage path to ship cleanly and fast.",
      model: "claude-sonnet-4-5",
      color: "green",
    },
    {
      id: "skeptic",
      name: "Skeptic",
      role: "Probes edge cases, security boundaries, and failure modes.",
      model: "claude-opus-4-5",
      color: "orange",
    },
    {
      id: "engineer",
      name: "Systems Engineer",
      role: "Evaluates memory budgets, IPC latency, and maintainability.",
      model: "claude-sonnet-4-5",
      color: "blue",
    },
    {
      id: "designer",
      name: "Product Designer",
      role: "Critiques hierarchy, accessibility, keyboard flow, and visual calm.",
      model: "gemini-2.5-pro",
      color: "purple",
    },
  ],
  recent: [
    {
      id: "qa",
      name: "Release Auditor",
      role: "Verifies public-repo hygiene and test completeness.",
      model: "claude-sonnet-4-5",
      color: "pink",
    },
  ],
  parties: [
    {
      id: 1,
      title: "Single-Window Electron Memory Discipline",
      topic:
        "Should secondary tools (Calendar, Diary, Browser, File Viewer) live as lazy routes/modals inside one BrowserWindow or spawn auxiliary windows?",
      status: "paused",
      why: "Paused after turn 4 so you can weigh in",
      personas: [
        {
          id: "p1",
          name: "Systems Engineer",
          role: "Focuses on RSS budgets and Chromium renderer isolation",
          model: "claude-sonnet-4-5",
          color: "blue",
        },
        {
          id: "p2",
          name: "Skeptic",
          role: "Challenges multi-monitor workflows and keyboard routing",
          model: "claude-opus-4-5",
          color: "orange",
        },
        {
          id: "p3",
          name: "Product Designer",
          role: "Evaluates calm transitions and split-pane ergonomics",
          model: "gemini-2.5-pro",
          color: "purple",
        },
      ],
      turns: 4,
      maxTurns: 12,
      tokens: 18_400,
      maxTokens: 150_000,
      cost: 0.14,
      created: localTimeIso(0, 7, 30),
      updated: localTimeIso(0, 8, 5),
      speaking: null,
      last: "Product Designer: Keep one BrowserWindow and give File Viewer a toggleable modal or side-split pane.",
    },
    {
      id: 2,
      title: "Design Token Contrast Guardrails",
      topic: "Verify Paper Light and Paper Dark contrast math for custom accent overrides.",
      status: "done",
      why: "Reached agreed summary",
      personas: [
        { id: "p1", name: "Optimist", role: "Ships pragmatic contrast clamps", model: "claude-sonnet-4-5", color: "green" },
        { id: "p2", name: "Skeptic", role: "Tests extreme color inputs", model: "claude-opus-4-5", color: "orange" },
      ],
      turns: 6,
      maxTurns: 6,
      tokens: 24_200,
      maxTokens: 150_000,
      cost: 0.19,
      created: localTimeIso(-1, 14, 0),
      updated: localTimeIso(-1, 14, 22),
      speaking: null,
      last: "Skeptic: Confirm WCAG AA >= 4.5:1 threshold before saving accent changes.",
    },
  ],
};

export const PREVIEW_PARTY_MESSAGES: Record<number, readonly PartyMessage[]> = {
  1: [
    {
      id: 11,
      party: 1,
      who: "p1",
      name: "Systems Engineer",
      kind: "turn",
      text: "Keeping a single BrowserWindow avoids duplicating V8 heaps and Chromium GPU surfaces (~95 MB saved per eliminated window).",
      model: "claude-sonnet-4-5",
      tokens: 4200,
      cost: 0.03,
      cut: false,
      at: localTimeIso(0, 7, 35),
    },
    {
      id: 12,
      party: 1,
      who: "p2",
      name: "Skeptic",
      kind: "turn",
      text: "What about referencing a PDF spec or calendar while keeping chat open? Pure full-screen route swaps hide the active room.",
      model: "claude-opus-4-5",
      tokens: 4900,
      cost: 0.05,
      cut: false,
      at: localTimeIso(0, 7, 42),
    },
    {
      id: 13,
      party: 1,
      who: "owner",
      name: "You",
      kind: "steer",
      text: "Factor in SplitPane support for File Viewer and Report panel.",
      model: null,
      tokens: 0,
      cost: 0,
      cut: false,
      at: localTimeIso(0, 7, 50),
    },
    {
      id: 14,
      party: 1,
      who: "p3",
      name: "Product Designer",
      kind: "turn",
      text: "That solves both constraints cleanly: lazy-load secondary views in the single window, and let File Viewer toggle between centered modal and side SplitPane.",
      model: "gemini-2.5-pro",
      tokens: 5100,
      cost: 0.04,
      cut: false,
      at: localTimeIso(0, 8, 5),
    },
  ],
  2: [
    {
      id: 21,
      party: 2,
      who: "p1",
      name: "Optimist",
      kind: "turn",
      text: "Mix low-contrast accents toward background until AA contrast >= 4.5:1 holds.",
      model: "claude-sonnet-4-5",
      tokens: 3800,
      cost: 0.03,
      cut: false,
      at: localTimeIso(-1, 14, 5),
    },
  ],
};

export const PREVIEW_DARK_ROOM: DarkRoom = {
  model: "DeepSeek V4.1 Flash",
  where: "DeepSeek V4.1 Flash · Isolated Room",
  busy: false,
  chat: [
    {
      id: 1,
      mine: true,
      role: "user",
      text: "Compare tradeoffs between local SQLite WAL mode and replicated snapshots for single-user desktop tools.",
      at: localTimeIso(0, 8, 12),
    },
    {
      id: 2,
      mine: false,
      role: "assistant",
      text: "In a single-user local architecture:\n\n1. **SQLite WAL** gives concurrent reads alongside one writer with microsecond local transactions.\n2. **Snapshots (`VACUUM INTO`)** produce point-in-time consistent backups without blocking active streams.\n3. **Off-the-record isolation** keeps scratch exploration separate from your long-term memory graph.",
      at: localTimeIso(0, 8, 12),
    },
  ],
};

export const PREVIEW_BROWSER: BrowserInfo = {
  connected: true,
  url: "https://docs.emberhut.com/architecture/adr-0040",
  title: "ADR 0040 — Electron Desktop & Design System",
  driver: "Ember",
  task: 204,
  control: "agent",
  handoff: null,
  at: new Date().toISOString(),
  chromeUI: false,
  device: null,
  tabs: [
    { id: 1, url: "https://docs.emberhut.com/architecture/adr-0040", title: "ADR 0040 — Electron Desktop", active: true },
    { id: 2, url: "https://github.com/emberhuthq/emberhut", title: "emberhuthq/emberhut", active: false },
    { id: 3, url: "http://127.0.0.1:5173/?view=gallery", title: "Design System Gallery", active: false },
  ],
  fileRequest: null,
};

export const PREVIEW_FACTS: FactsPage = {
  facts: [
    {
      id: "person-alex",
      category: "people",
      title: "Alex Rivera",
      text: "Staff systems architect leading Rust sidecar runtime and protocol stability.",
      source: "Chat & Calendar",
      updated: localTimeIso(-1, 15, 0),
      now: "Reviewing Electron IPC boundary & macOS notarization pipeline",
      nowAt: localTimeIso(0, 9, 0),
      important: true,
      chats: ["Desktop Shell", "Local Hut Runtime"],
      project: "Desktop Shell",
      profile: "pin",
    },
    {
      id: "person-sam",
      category: "people",
      title: "Sam Chen",
      text: "Design lead overseeing typography scales, Paper Dark/Light contrast, and motion cadence.",
      source: "Design System Review",
      updated: localTimeIso(-2, 11, 20),
      now: "Finalizing Calendar conflict columns & Weekly Report chart proportions",
      nowAt: localTimeIso(-1, 14, 0),
      important: false,
      chats: ["Design System", "Emberhut"],
      project: "Design System",
    },
    {
      id: "person-jordan",
      category: "people",
      title: "Jordan Patel",
      text: "QA engineer maintaining Playwright visual regression snapshots across Linux & macOS.",
      source: "Release Pipeline",
      updated: localTimeIso(-4, 18, 10),
      now: "Auditing keyboard focus rings across modal dialogs",
      important: false,
      chats: ["Release Pipeline"],
      project: "Release Pipeline",
    },
    {
      id: "pref-1",
      category: "preferences",
      title: "Concise status summaries",
      text: "Prefer crisp tabular numbers and explicit file links without filler commentary.",
      source: "Room 1",
      updated: localTimeIso(-3, 10, 0),
      profile: "pin",
    },
    {
      id: "work-1",
      category: "work",
      title: "Single BrowserWindow architecture",
      text: "Secondary tools mount inside the main window via lazy routes and split drawers.",
      source: "ADR 0040",
      updated: localTimeIso(-2, 9, 30),
    },
    {
      id: "pending-1",
      category: "preferences",
      title: "Quiet hours window",
      text: "Hold non-urgent routine digests between 22:30 and 07:30 local time.",
      source: "Scheduled Digest",
      updated: localTimeIso(0, 7, 15),
      pending: true,
    },
  ],
  lessons: [{ id: 1, text: "Always validate contrast ratios before persisting custom theme accents.", at: localTimeIso(-2, 12, 0) }],
  trials: [
    {
      id: 71,
      text: "Wait for typecheck and Vitest to pass before suggesting PR creation.",
      at: localTimeIso(-1, 10, 0),
      ends: localTimeIso(6, 10, 0),
      said: "Run the full workspace check suite before opening a PR.",
      lesson: "Include full verification output",
    },
  ],
};

export const PREVIEW_SWITCHES: SwitchPage = {
  at: new Date().toISOString(),
  account: "Work Account",
  live: true,
  mcp: [
    {
      name: "emberhut-core",
      state: "connected",
      error: null,
      source: "built-in",
      kind: "core",
      on: true,
      fixed: true,
      note: "Tasks, goals, rooms",
    },
    {
      name: "calendar-bridge",
      state: "connected",
      error: null,
      source: "mac-helper",
      kind: "data",
      on: true,
      fixed: false,
      note: "Read-only calendars",
    },
    {
      name: "github-read",
      state: "connected",
      error: null,
      source: "mcp",
      kind: "code",
      on: true,
      fixed: false,
      note: "Issues and PR status",
    },
    {
      name: "slack-socket",
      state: "needs-auth",
      error: "Token refresh queued",
      source: "mcp",
      kind: "chat",
      on: false,
      fixed: false,
      note: null,
    },
  ],
  skills: [
    { name: "desktop-audit", description: "Checks semantic tokens, spacing, and contrast.", source: "workspace", on: true },
    { name: "release-notes", description: "Drafts concise changelogs from merged PRs.", source: "builtin", on: true },
  ],
  note: null,
};

export const PREVIEW_CHROME: readonly ChromeProfile[] = [
  {
    id: 1,
    name: "work-chrome",
    label: "Work",
    email: "workspace@example.com",
    machine: "workstation-1",
    os: "Linux",
    version: "1.4.2",
    browser: "Chrome 132",
    outdated: false,
    connected: true,
    seen: new Date(Date.now() - 25_000).toISOString(),
    created: localTimeIso(-20, 10, 0),
    grant: null,
    paused: null,
    control: "owner",
    handoff: null,
    task: null,
    tasks: [],
  },
];

export const PREVIEW_CHROME_PAIRING: readonly ChromePairing[] = [];

export const PREVIEW_PROVIDER: AgentProvider = {
  provider: "anthropic",
  keySet: true,
  keyHint: "…49a2",
  baseUrl: "https://api.anthropic.com",
  model: "claude-sonnet-4-5",
  fastModel: "claude-haiku-4-5",
  checkedAt: new Date(Date.now() - 300_000).toISOString(),
  usable: true,
  inUse: true,
};

export const PREVIEW_AGENTS: readonly Agent[] = [
  {
    id: "main",
    name: "Ember",
    principal: "owner",
    room: 1,
    enabled: true,
    pendingApprovals: 0,
    persona: "Primary workspace assistant with full task & project context.",
    workerShell: false,
  },
  {
    id: "release-bot",
    name: "Release Steward",
    principal: "agent:release-bot",
    room: 5,
    enabled: true,
    pendingApprovals: 1,
    persona: "Monitors build pipelines, tags, and static release feeds; asks before publishing.",
    project: 13,
    workerShell: false,
  },
];

export const PREVIEW_AGENT_POLICIES: Record<string, Policy[]> = {
  main: [],
  "release-bot": [
    { kind: "deploy", approver: "owner", approvers: ["owner"] },
    { kind: "send", approver: "owner", approvers: ["owner", "ops-lead"] },
    { kind: "create", approver: "none", approvers: ["none"] },
  ],
};

export const PREVIEW_APPROVERS: readonly Approver[] = [
  { id: "ops-lead", name: "Ops Approver", slackWorkspace: "T01234", slackUser: "U98765", webhookUrl: null, link: true },
];

export const PREVIEW_TRUSTED_REQUESTERS: readonly TrustedRequester[] = [
  { requester: "Engineering CI", agent: "release-bot", channel_kind: "app", workspace: "ci", user: "ci-runner" },
];

export const PREVIEW_NODE_CARD: NodeCard = {
  room: 1,
  summary:
    "Goal: Ship desktop app views with strict --eh-* token usage.\nStatus: Chat & shell landed; workspace views and settings completing.\nConstraints: Single BrowserWindow, Electron + React shell.",
  updatedAt: new Date(Date.now() - 1_800_000).toISOString(),
};

export const PREVIEW_NODE_LINKS: readonly NodeLink[] = [
  {
    id: 1,
    from: 1,
    to: 2,
    peer: 2,
    peerName: "Desktop Shell",
    kind: "depends_on",
    direction: "outgoing",
    note: "Router outlets and deep links integrate here",
    createdAt: localTimeIso(-1, 10, 0),
    updatedAt: localTimeIso(-1, 10, 0),
  },
  {
    id: 2,
    from: 3,
    to: 1,
    peer: 3,
    peerName: "Design System",
    kind: "informs",
    direction: "incoming",
    note: "Semantic palette variables synced to /api/theme",
    createdAt: localTimeIso(-2, 14, 0),
    updatedAt: localTimeIso(-2, 14, 0),
  },
];

const SAMPLE_SVG_MARKUP = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
  <rect width="640" height="360" rx="18" fill="rgb(32, 26, 22)" />
  <rect x="28" y="28" width="584" height="304" rx="12" fill="rgb(44, 36, 30)" stroke="rgb(92, 78, 66)" />
  <circle cx="140" cy="180" r="64" fill="rgb(224, 106, 59)" opacity="0.22" />
  <circle cx="140" cy="180" r="36" fill="rgb(224, 106, 59)" />
  <rect x="240" y="106" width="320" height="24" rx="6" fill="rgb(245, 237, 227)" opacity="0.9" />
  <rect x="240" y="146" width="248" height="14" rx="4" fill="rgb(183, 170, 153)" opacity="0.7" />
  <rect x="240" y="176" width="286" height="14" rx="4" fill="rgb(183, 170, 153)" opacity="0.5" />
  <rect x="240" y="220" width="136" height="34" rx="8" fill="rgb(224, 106, 59)" />
  <rect x="392" y="220" width="136" height="34" rx="8" fill="rgb(72, 60, 50)" />
</svg>`;

export const PREVIEW_SAMPLE_FILES: readonly ChatFile[] = [
  {
    name: "architecture-overview.svg",
    kind: "image",
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SAMPLE_SVG_MARKUP)}`,
  },
  {
    name: "desktop-parity-notes.md",
    kind: "file",
    url: "preview://file/desktop-parity-notes.md",
  },
  {
    name: "calendarLayout.ts",
    kind: "file",
    url: "preview://file/calendarLayout.ts",
  },
  {
    name: "runtime-profile.html",
    kind: "file",
    url: "preview://runtime-profile.html",
  },
  {
    name: "spec-v1.pdf",
    kind: "file",
    url: "preview://file/spec-v1.pdf",
  },
  {
    name: "deploy-bundle.sh",
    kind: "file",
    url: "preview://file/deploy-bundle.sh",
  },
];

export const PREVIEW_FILE_TEXT_CONTENT: Record<string, string> = {
  "preview://file/desktop-parity-notes.md": `# Desktop Parity Architecture Notes

All screens share the semantic \`--eh-*\` token layer synced with \`GET /api/theme\`.

## Highlights

- **Single BrowserWindow**: Secondary workspaces render as lazy routes and split drawers.
- **File Safety**: Executable artifacts (\`.sh\`, \`.exe\`, \`.app\`) never launch directly; code previews stay safely sandboxed.
- **Zero Hardcoded Hex**: Every chart, ring, and badge reacts immediately to Paper Dark, Paper Light, and Blue presets.
`,
  "preview://file/calendarLayout.ts": `export interface LayoutBlock {
  id: string;
  column: number;
  columns: number;
  topPx: number;
  heightPx: number;
}

/** Places overlapping calendar blocks side by side without mutating input intervals. */
export function layoutDayBlocks(intervals: Array<{ id: string; startHour: number; endHour: number }>): LayoutBlock[] {
  const sorted = [...intervals].sort((a, b) => a.startHour - b.startHour || b.endHour - a.endHour);
  return sorted.map((item, idx) => ({
    id: item.id,
    column: idx % 2,
    columns: sorted.length > 1 ? 2 : 1,
    topPx: item.startHour * 52,
    heightPx: Math.max(18, (item.endHour - item.startHour) * 52),
  }));
}
`,
  "preview://file/deploy-bundle.sh": `#!/usr/bin/env bash
set -euo pipefail
echo "Signed package inspection script (read-only preview)"
`,
};

export const PREVIEW_SETUP: SetupPage = {
  items: [
    { id: "agent", state: "ready", detail: "The assistant and its workers run on the agent CLI." },
    { id: "provider", state: "ready", detail: "The agent runs on the saved Anthropic API key." },
    { id: "accounts", state: "ready", detail: "2 of 2 accounts logged in." },
    { id: "devices", state: "ready", detail: "2 devices signed in." },
    { id: "mac", state: "ready", detail: "Online." },
    { id: "chrome", state: "ready", detail: "1 profile paired, 1 online." },
    { id: "gmail", state: "ready", detail: "1 account signed in: personal." },
    { id: "slack", state: "missing", detail: "No Slack token is saved." },
    { id: "whatsapp", state: "missing", detail: "The assistant's number isn't linked (unlinked)." },
  ],
};

export const PREVIEW_WHATSAPP: WhatsAppState = {
  on: true,
  state: "unlinked",
  number: null,
  error: null,
  linking: false,
  chats: [],
  sent: [],
};

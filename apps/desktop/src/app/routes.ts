import type { EmberhutState } from "@/api/types.ts";
import { COMPOSER_TEXT_MAX, LINK_SCHEME } from "@/api/wire.ts";

export type SettingsPane =
  | "ember"
  | "appearance"
  | "devices"
  | "connections"
  | "sharing"
  | "privacy"
  | "advanced"
  | "account"
  | "chrome"
  | "aboutYou"
  | "credentials"
  | "agents"
  | "updates";

export type DesktopRoute =
  | { kind: "room"; roomId: number }
  | { kind: "needs" }
  | { kind: "tasks"; viewId?: string; owner?: "owner" | "assistant" }
  | { kind: "task"; taskId: number }
  | { kind: "sessions" }
  | { kind: "session"; sessionId: string; agentId?: string }
  | { kind: "approvals" }
  | { kind: "approval"; approvalId: number }
  | { kind: "projects" }
  | { kind: "project"; projectId: number }
  | { kind: "goals" }
  | { kind: "goal"; goalId: number }
  | { kind: "people" }
  | { kind: "person"; personId: string }
  | { kind: "report" }
  | { kind: "machines" }
  | { kind: "environment"; environmentId?: string }
  | { kind: "jobs" }
  | { kind: "job"; jobId: string }
  | { kind: "scheduled" }
  | { kind: "nodeDetails"; roomId: number }
  | { kind: "settings"; pane?: SettingsPane; pluginId?: string }
  | { kind: "calendar" }
  | { kind: "diary" }
  | { kind: "note" }
  | { kind: "party"; partyId?: number }
  | { kind: "dark" }
  | { kind: "browser" }
  | { kind: "onboarding" }
  | { kind: "connect" }
  | { kind: "gallery" };

export type RouteKind = DesktopRoute["kind"];

export interface RouteMeta {
  kind: RouteKind;
  label: string;
  phase: 1 | 2 | 3 | 4;
  summary: string;
}

export const PHASE_ROUTE_META: Record<RouteKind, RouteMeta> = {
  room: { kind: "room", label: "Chat Room", phase: 2, summary: "Flagship streaming chat, chronicle spine, quoting, pinning, and queue." },
  connect: { kind: "connect", label: "Connect Hut", phase: 1, summary: "Local hut sidecar, remote server pairing, and credentials vault." },
  gallery: { kind: "gallery", label: "Design System", phase: 1, summary: "Live design tokens and primitive component gallery." },
  needs: {
    kind: "needs",
    label: "Needs You",
    phase: 3,
    summary: "Prioritized decisions, asks, and inline approval cards grouped by urgency.",
  },
  tasks: { kind: "tasks", label: "Tasks", phase: 3, summary: "Open and done tasks with smart filters and saved views." },
  task: {
    kind: "task",
    label: "Task Detail",
    phase: 3,
    summary: "Full task brief, interactive plan checklist, runs, artifacts, and messages.",
  },
  sessions: {
    kind: "sessions",
    label: "Sessions",
    phase: 3,
    summary: "Runner coding sessions, external threads, and new session launcher.",
  },
  session: {
    kind: "session",
    label: "Session Viewer",
    phase: 3,
    summary: "Live session transcript, subagent traces, model/effort controls, and steer.",
  },
  approvals: { kind: "approvals", label: "Approvals", phase: 3, summary: "Pending and past action approval requests across agents." },
  approval: {
    kind: "approval",
    label: "Approval Detail",
    phase: 3,
    summary: "Cryptographic payload inspection with Approve/Reject controls.",
  },
  projects: {
    kind: "projects",
    label: "Projects",
    phase: 4,
    summary: "Active, paused, and archived projects with areas, priorities, and deadlines.",
  },
  project: { kind: "project", label: "Project", phase: 4, summary: "Project goals, area trees, milestones, and active tasks." },
  goals: { kind: "goals", label: "Goals", phase: 4, summary: "Ultimate concern and ranked goals with weekly progress rings." },
  goal: { kind: "goal", label: "Goal", phase: 4, summary: "Goal progress, todos, and aligned projects." },
  people: { kind: "people", label: "People", phase: 4, summary: "Searchable directory of people, 'now' cards, linked chats, and facts." },
  person: { kind: "person", label: "People", phase: 4, summary: "Shared context, recent rooms, and remembered facts." },
  report: { kind: "report", label: "Weekly Report", phase: 4, summary: "Eight-week throughput trend, goal rollups, and finished work." },
  machines: {
    kind: "machines",
    label: "Machines",
    phase: 4,
    summary: "Compute plane: this machine's role, connected huts, hardware telemetry, and runner pairing.",
  },
  environment: {
    kind: "environment",
    label: "Connection Diagnostics",
    phase: 4,
    summary: "Health probes, connection details, and troubleshooting actions.",
  },
  jobs: {
    kind: "jobs",
    label: "Activity",
    phase: 4,
    summary: "Execution plane: live sessions, workers, background services, and schedules across your machines.",
  },
  job: { kind: "job", label: "Job Detail", phase: 4, summary: "Command, logs, ports, and lifecycle controls for a background job." },
  scheduled: {
    kind: "scheduled",
    label: "Scheduled",
    phase: 4,
    summary: "Check-ins, watches, and recurring schedules inside Activity.",
  },
  nodeDetails: { kind: "nodeDetails", label: "Node Details", phase: 4, summary: "Distilled room card and sideways node links." },
  settings: { kind: "settings", label: "Settings", phase: 4, summary: "Appearance, devices, agents, accounts, connections, and updates." },
  calendar: { kind: "calendar", label: "Calendar", phase: 4, summary: "Day, week, and month view of calendar events and task deadlines." },
  diary: { kind: "diary", label: "Diary", phase: 4, summary: "Daily notes and assistant journal entries." },
  note: { kind: "note", label: "Quick Note", phase: 4, summary: "Fast distraction-free note capture saved directly to the diary." },
  party: { kind: "party", label: "Party", phase: 4, summary: "Multi-persona collaborative AI room with live turns and caps." },
  dark: { kind: "dark", label: "Dark Room", phase: 4, summary: "Private ephemeral conversation excluded from long-term memory." },
  browser: {
    kind: "browser",
    label: "Live Browser",
    phase: 4,
    summary: "Remote browser viewport with live frames and Take Over controls.",
  },
  onboarding: {
    kind: "onboarding",
    label: "Setup Wizard",
    phase: 4,
    summary: "Guided setup for local Hut sidecar, remote pairing, model provider, and mobile reach.",
  },
};

export function routeKey(route: DesktopRoute): string {
  switch (route.kind) {
    case "room":
      return `room:${route.roomId}`;
    case "tasks":
      if (route.owner && route.viewId) return `tasks:${route.owner}:${route.viewId}`;
      if (route.owner) return `tasks:${route.owner}`;
      return route.viewId ? `tasks:${route.viewId}` : "tasks";
    case "task":
      return `task:${route.taskId}`;
    case "session":
      return route.agentId ? `session:${route.sessionId}:${route.agentId}` : `session:${route.sessionId}`;
    case "approval":
      return `approval:${route.approvalId}`;
    case "project":
      return `project:${route.projectId}`;
    case "goal":
      return `goal:${route.goalId}`;
    case "person":
      return `person:${route.personId}`;
    case "environment":
      return route.environmentId ? `environment:${route.environmentId}` : "environment";
    case "job":
      return `job:${route.jobId}`;
    case "nodeDetails":
      return `nodeDetails:${route.roomId}`;
    case "settings":
      if (route.pane && route.pluginId) return `settings:${route.pane}:${route.pluginId}`;
      return route.pane ? `settings:${route.pane}` : "settings";
    case "party":
      return route.partyId !== undefined ? `party:${route.partyId}` : "party";
    default:
      return route.kind;
  }
}

export function sameRoute(a: DesktopRoute, b: DesktopRoute): boolean {
  return routeKey(a) === routeKey(b);
}

export function routeTitle(route: DesktopRoute, state?: EmberhutState | null): string {
  if (route.kind === "room") {
    const found = state?.rooms?.find((r) => r.id === route.roomId);
    if (found) return found.name;
    return route.roomId === 1 ? (state?.emberName?.name ?? "Emberhut") : `Room #${route.roomId}`;
  }
  if (route.kind === "task") {
    const found = state?.issues?.find((t) => t.id === route.taskId);
    return found ? `${found.key} · ${found.title}` : `Task #${route.taskId}`;
  }
  if (route.kind === "project") {
    const found = state?.projects?.find((p) => p.id === route.projectId);
    return found ? found.name : `Project #${route.projectId}`;
  }
  if (route.kind === "tasks") {
    if (route.owner === "assistant") {
      return `With ${state?.emberName?.name?.trim() || "Ember"}`;
    }
    if (route.owner === "owner") {
      return "My Tasks";
    }
    return PHASE_ROUTE_META.tasks.label;
  }
  if (route.kind === "goal") {
    const found = state?.goals?.find((g) => g.id === route.goalId);
    return found ? found.title : `Goal #${route.goalId}`;
  }
  if (route.kind === "settings" && route.pane === "connections") {
    return "Connections";
  }
  return PHASE_ROUTE_META[route.kind].label;
}

export interface ParsedDeepLink {
  route: DesktopRoute;
  draftText?: string;
}

const SETTINGS_PANES: ReadonlySet<SettingsPane> = new Set<SettingsPane>([
  "ember",
  "appearance",
  "devices",
  "connections",
  "sharing",
  "privacy",
  "advanced",
  "account",
  "chrome",
  "aboutYou",
  "credentials",
  "agents",
  "updates",
]);

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^T-/i, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function normalizeDeepLinkPluginId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const cleaned = decoded
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return cleaned || undefined;
}

/** Parses `emberhut://...` deep links matching `docs/desktop-parity-matrix.md` across all 20+ desktop routes. */
export function parseDeepLink(rawUrl: string): ParsedDeepLink | null {
  if (!rawUrl || !rawUrl.toLowerCase().startsWith(LINK_SCHEME)) return null;
  const withoutHash = rawUrl.split("#")[0] ?? rawUrl;
  let parsed: URL;
  try {
    parsed = new URL(withoutHash);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length > 2) return null;

  switch (host) {
    case "chat": {
      const rawText = parsed.searchParams.get("text");
      const rawRoom = parsed.searchParams.get("room") ?? segments[0];
      const parsedRoom = rawRoom ? Number.parseInt(rawRoom, 10) : 1;
      const roomId = Number.isFinite(parsedRoom) && parsedRoom > 0 ? parsedRoom : 1;
      const draftText = rawText ? rawText.slice(0, COMPOSER_TEXT_MAX) : undefined;
      return { route: { kind: "room", roomId }, ...(draftText ? { draftText } : {}) };
    }
    case "task": {
      const id = parsePositiveInt(segments[0]);
      return id ? { route: { kind: "task", taskId: id } } : { route: { kind: "tasks" } };
    }
    case "needs":
      return { route: { kind: "needs" } };
    case "tasks": {
      const rawOwner = parsed.searchParams.get("owner");
      const owner = rawOwner === "owner" || rawOwner === "assistant" ? rawOwner : undefined;
      const viewId = segments[0] ? decodeURIComponent(segments[0]) : undefined;
      return {
        route: {
          kind: "tasks",
          ...(viewId ? { viewId } : {}),
          ...(owner ? { owner } : {}),
        },
      };
    }
    case "with-agent":
      return { route: { kind: "tasks", owner: "assistant" } };
    case "my-tasks":
      return { route: { kind: "tasks", owner: "owner" } };
    case "machines":
    case "huts":
      return { route: { kind: "machines" } };
    case "settings": {
      if (segments[0]?.toLowerCase() === "plugins") {
        const pluginId = normalizeDeepLinkPluginId(segments[1]);
        return pluginId
          ? { route: { kind: "settings", pane: "connections", pluginId } }
          : { route: { kind: "settings", pane: "connections" } };
      }
      const candidate = segments[0] as SettingsPane | undefined;
      return candidate && SETTINGS_PANES.has(candidate)
        ? { route: { kind: "settings", pane: candidate } }
        : { route: { kind: "settings" } };
    }
    case "connections":
    case "plugins":
    case "plugin": {
      const pluginId = normalizeDeepLinkPluginId(segments[0]);
      return pluginId
        ? { route: { kind: "settings", pane: "connections", pluginId } }
        : { route: { kind: "settings", pane: "connections" } };
    }
    case "scheduled":
      return { route: { kind: "scheduled" } };
    case "approvals":
      return { route: { kind: "approvals" } };
    case "approval": {
      const id = parsePositiveInt(segments[0]);
      return id ? { route: { kind: "approval", approvalId: id } } : { route: { kind: "approvals" } };
    }
    case "browser":
      return { route: { kind: "browser" } };
    case "calendar":
      return { route: { kind: "calendar" } };
    case "sessions":
      return { route: { kind: "sessions" } };
    case "session": {
      const id = segments[0];
      return id ? { route: { kind: "session", sessionId: decodeURIComponent(id) } } : { route: { kind: "sessions" } };
    }
    case "dark":
      return { route: { kind: "dark" } };
    case "diary":
      return { route: { kind: "diary" } };
    case "note":
      return { route: { kind: "note" } };
    case "party": {
      const id = parsePositiveInt(segments[0]);
      return id ? { route: { kind: "party", partyId: id } } : { route: { kind: "party" } };
    }
    case "projects":
      return { route: { kind: "projects" } };
    case "project": {
      const id = parsePositiveInt(segments[0]);
      return id ? { route: { kind: "project", projectId: id } } : { route: { kind: "projects" } };
    }
    case "goals":
      return { route: { kind: "goals" } };
    case "goal": {
      const id = parsePositiveInt(segments[0]);
      return id ? { route: { kind: "goal", goalId: id } } : { route: { kind: "goals" } };
    }
    case "people":
      return { route: { kind: "people" } };
    case "person": {
      const id = segments[0];
      return id ? { route: { kind: "person", personId: decodeURIComponent(id) } } : { route: { kind: "people" } };
    }
    case "report":
    case "weekly":
      return { route: { kind: "report" } };
    case "jobs":
    case "working":
    case "activity":
      return { route: { kind: "jobs" } };
    case "job": {
      const id = segments[0];
      return id ? { route: { kind: "job", jobId: decodeURIComponent(id) } } : { route: { kind: "jobs" } };
    }
    case "environments":
    case "environment": {
      const id = segments[0];
      return id ? { route: { kind: "environment", environmentId: decodeURIComponent(id) } } : { route: { kind: "environment" } };
    }
    case "node":
    case "nodedetails": {
      const id = parsePositiveInt(segments[0]) ?? 1;
      return { route: { kind: "nodeDetails", roomId: id } };
    }
    case "onboarding":
    case "setup":
      return { route: { kind: "onboarding" } };
    case "connect":
      return { route: { kind: "connect" } };
    case "gallery":
      return { route: { kind: "gallery" } };
    default:
      return null;
  }
}

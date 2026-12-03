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
  | { kind: "tasks"; viewId?: string }
  | { kind: "task"; taskId: number }
  | { kind: "sessions" }
  | { kind: "session"; sessionId: string; agentId?: string }
  | { kind: "approvals" }
  | { kind: "approval"; approvalId: number }
  | { kind: "project"; projectId: number }
  | { kind: "goal"; goalId: number }
  | { kind: "person"; personId: string }
  | { kind: "report" }
  | { kind: "machines" }
  | { kind: "environment"; environmentId?: string }
  | { kind: "jobs" }
  | { kind: "job"; jobId: string }
  | { kind: "scheduled" }
  | { kind: "nodeDetails"; roomId: number }
  | { kind: "settings"; pane?: SettingsPane }
  | { kind: "calendar" }
  | { kind: "diary" }
  | { kind: "note" }
  | { kind: "party"; partyId?: number }
  | { kind: "dark" }
  | { kind: "browser" }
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
  project: { kind: "project", label: "Project", phase: 4, summary: "Project goals, area trees, milestones, and active tasks." },
  goal: { kind: "goal", label: "Goal", phase: 4, summary: "Goal progress, todos, and aligned projects." },
  person: { kind: "person", label: "People", phase: 4, summary: "Shared context, recent rooms, and remembered facts." },
  report: { kind: "report", label: "Weekly Report", phase: 4, summary: "Eight-week throughput trend, goal rollups, and finished work." },
  machines: {
    kind: "machines",
    label: "Huts & Machines",
    phase: 4,
    summary: "CPU, memory, GPU, disk, battery, and runner health telemetry.",
  },
  environment: {
    kind: "environment",
    label: "Environments",
    phase: 4,
    summary: "Connected tools, extensions, and local runtime diagnostics.",
  },
  jobs: { kind: "jobs", label: "Working Jobs", phase: 4, summary: "Active background processes, ports, resource usage, and stop actions." },
  job: { kind: "job", label: "Job Detail", phase: 4, summary: "Command, logs, ports, and lifecycle controls for a background job." },
  scheduled: {
    kind: "scheduled",
    label: "Scheduled",
    phase: 4,
    summary: "Check-ins, watches, and recurring schedules with cancel controls.",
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
};

export function routeKey(route: DesktopRoute): string {
  switch (route.kind) {
    case "room":
      return `room:${route.roomId}`;
    case "tasks":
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
  if (route.kind === "goal") {
    const found = state?.goals?.find((g) => g.id === route.goalId);
    return found ? found.title : `Goal #${route.goalId}`;
  }
  return PHASE_ROUTE_META[route.kind].label;
}

export interface ParsedDeepLink {
  route: DesktopRoute;
  draftText?: string;
}

/** Parses `emberhut://...` deep links matching `docs/desktop-parity-matrix.md`. */
export function parseDeepLink(rawUrl: string): ParsedDeepLink | null {
  if (!rawUrl.startsWith(LINK_SCHEME)) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  switch (host) {
    case "chat": {
      const rawRoom = parsed.searchParams.get("room");
      const parsedRoom = rawRoom ? Number.parseInt(rawRoom, 10) : 1;
      const roomId = Number.isFinite(parsedRoom) && parsedRoom > 0 ? parsedRoom : 1;
      const rawText = parsed.searchParams.get("text");
      const draftText = rawText ? rawText.slice(0, COMPOSER_TEXT_MAX) : undefined;
      return { route: { kind: "room", roomId }, draftText };
    }
    case "task": {
      const id = Number.parseInt(segments[0] ?? "", 10);
      return Number.isFinite(id) && id > 0 ? { route: { kind: "task", taskId: id } } : { route: { kind: "tasks" } };
    }
    case "needs":
      return { route: { kind: "needs" } };
    case "tasks":
      return { route: { kind: "tasks" } };
    case "machines":
      return { route: { kind: "machines" } };
    case "settings":
      return { route: { kind: "settings" } };
    case "scheduled":
      return { route: { kind: "scheduled" } };
    case "approvals":
      return { route: { kind: "approvals" } };
    case "approval": {
      const id = Number.parseInt(segments[0] ?? "", 10);
      return Number.isFinite(id) && id > 0 ? { route: { kind: "approval", approvalId: id } } : { route: { kind: "approvals" } };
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
      const id = Number.parseInt(segments[0] ?? "", 10);
      return Number.isFinite(id) && id > 0 ? { route: { kind: "party", partyId: id } } : { route: { kind: "party" } };
    }
    default:
      return null;
  }
}

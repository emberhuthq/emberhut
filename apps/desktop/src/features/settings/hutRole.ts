import type { Machine, RunnerRow } from "@/api/types.ts";
import type { BadgeTone } from "@/design-system/index.ts";
import type { HutStatusSnapshot } from "@/shared/ipc.ts";
import type { ConnectionMode } from "@/state/workspaceStore.ts";

export type MachineRoleKind = "central_hut" | "central_hut_and_runner" | "remote_client";

export interface MachineRoleSummary {
  kind: MachineRoleKind;
  badge: string;
  tone: BadgeTone;
  headline: string;
  description: string;
  endpointDisplay: string;
  localHutRunning: boolean;
}

function isLoopbackHost(host?: string | null): boolean {
  const normalized = host?.trim().toLowerCase();
  if (!normalized) return false;
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1" || normalized === "[::1]";
}

/** Returns true when `url` points at a loopback interface on this computer. */
export function isLoopbackUrl(url?: string | null): boolean {
  const trimmed = url?.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

/** Extracts a concise host:port label from a Hut server URL. */
export function formatHutHost(url?: string | null): string {
  const trimmed = url?.trim();
  if (!trimmed) return "remote hut";
  try {
    return new URL(trimmed).host || trimmed;
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").replace(/\/+$/, "") || "remote hut";
  }
}

/** Returns true when the connected Hut also has a local Runner/Worker attached on the host machine. */
export function hasLocalRunnerConnection(runners: readonly RunnerRow[] = [], machines: readonly Machine[] = []): boolean {
  const runnerMatch = runners.some((runner) => {
    if (!runner.connected) return false;
    const name = runner.name.trim().toLowerCase();
    const place = (runner.place ?? "").trim().toLowerCase();
    return name === "runner" || name === "local" || place.includes("this computer") || place.includes("local");
  });
  if (runnerMatch) return true;

  return machines.some((machine) => {
    if (machine.state === "offline" || machine.runner === null) return false;
    const id = machine.id.trim().toLowerCase();
    return isLoopbackHost(machine.host) || id === "runner" || id === "local";
  });
}

/** Classifies whether this desktop app is acting as a Central Hut, Central Hut + Local Runner, or Remote Client. */
export function resolveMachineRole(input: {
  connectionMode: ConnectionMode;
  activeUrl: string | null;
  primaryUrl: string | null;
  hutStatus: HutStatusSnapshot | null;
  runners?: readonly RunnerRow[];
  machines?: readonly Machine[];
}): MachineRoleSummary {
  const endpoint = input.activeUrl ?? input.primaryUrl ?? (input.hutStatus?.running ? input.hutStatus.url : null);
  const localSidecarMatchesEndpoint = Boolean(input.hutStatus?.running && input.hutStatus.url && input.hutStatus.url === endpoint);
  const isRemote = Boolean(endpoint) && !isLoopbackUrl(endpoint) && !localSidecarMatchesEndpoint;

  if (isRemote && endpoint) {
    const host = formatHutHost(endpoint);
    return {
      kind: "remote_client",
      badge: `Remote Client connected to ${host}`,
      tone: "info",
      headline: `Remote Client connected to ${host}`,
      description:
        "This desktop app connects to your Central Hut on another machine. Your rooms, memory, and tasks live there; pair this computer as a Runner/Worker if you also want coding sessions to run locally here.",
      endpointDisplay: endpoint,
      localHutRunning: Boolean(input.hutStatus?.running),
    };
  }

  const localRunner = hasLocalRunnerConnection(input.runners, input.machines);
  const endpointDisplay = endpoint ?? (input.connectionMode === "preview" ? "http://127.0.0.1:18990 (Preview)" : "http://127.0.0.1:18990");

  if (localRunner) {
    return {
      kind: "central_hut_and_runner",
      badge: "Central Hut + Local Runner",
      tone: "success",
      headline: "Central Hut + Local Runner",
      description:
        "This computer runs your Central Hut server (rooms, memory, tasks) and executes local Runner/Worker coding sessions. Your phone and other computers connect to this machine.",
      endpointDisplay,
      localHutRunning: Boolean(input.hutStatus?.running),
    };
  }

  return {
    kind: "central_hut",
    badge: "Central Hut",
    tone: input.hutStatus?.running || input.connectionMode === "live" ? "success" : "accent",
    headline: "This computer is your Central Hut",
    description:
      "Your central server and brain live here — rooms, memory, tasks, and local agent sessions run on this machine. Pair phones as Remote Clients or add other computers as Runners/Workers.",
    endpointDisplay,
    localHutRunning: Boolean(input.hutStatus?.running),
  };
}

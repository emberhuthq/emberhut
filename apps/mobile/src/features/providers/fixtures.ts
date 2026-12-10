/**
 * A providers page shaped like a real one, with neutral demo labels: the server's own account, a Home PC with three
 * Claude logins (one off) and the ACP agent, and a MacBook that didn't answer. The tests read it.
 */

import type { ProviderInstance, ProvidersPage } from "@/api";

const checked = "2026-12-10T10:00:00Z";

function instance(over: Partial<ProviderInstance> & Pick<ProviderInstance, "id" | "device" | "label" | "initials">): ProviderInstance {
  return {
    driver: "claude",
    enabled: true,
    health: { installed: true, version: "2.1.341", auth: "authenticated", authDetail: "max", checkedAt: checked },
    source: "runner",
    ...over,
  };
}

export const demoProviders: ProvidersPage = {
  descriptors: [
    { driver: "claude", label: "Claude Code", multiInstance: true },
    { driver: "acp", label: "ACP agent", multiInstance: false, modelPrefixes: ["gemini-"] },
    { driver: "http", label: "Claude API", multiInstance: true },
  ],
  instances: [
    instance({ id: "personal", device: "server", label: "Personal Claude", initials: "PC", accent: "#C2410C", source: "server" }),
    instance({ id: "personal", device: "Home (PC)", label: "Personal Claude", initials: "PC", accent: "#C2410C", order: 1 }),
    instance({
      id: "team",
      device: "Home (PC)",
      label: "Team Max",
      initials: "TM",
      accent: "#F59E0B",
      order: 2,
      groups: ["client"],
      groupsOnly: true,
    }),
    instance({ id: "team4", device: "Home (PC)", label: "Team Max 4", initials: "TM", enabled: false, order: 3 }),
    instance({
      id: "acp",
      driver: "acp",
      device: "Home (PC)",
      label: "Gemini (agy)",
      initials: "AG",
      accent: "#1D4ED8",
      health: { installed: true, version: "1.5.22", auth: "authenticated", authDetail: "oauth", checkedAt: "2026-12-10T10:02:00Z" },
    }),
  ],
  unreachable: ["MacBook"],
};

/** UI anchor slots exposed by Desktop and Mobile hosts for microkernel plugins (`ADR 0042`). */
export type PluginSlotKind = "chat.rightRail" | "sidebar.section" | "task.badge" | "command.palette" | "settings.panel";

/** Operational health status reported by `GET /api/plugins`. */
export type PluginHealthStatus = "healthy" | "degraded" | "circuit_open" | "disabled" | "failed";

/** Health snapshot for one registered plugin. */
export interface PluginHealthInfo {
  status: PluginHealthStatus;
  message?: string | null;
  consecutiveFailures: number;
  totalFailures: number;
  lastError?: string | null;
  checkedAt?: string | null;
}

/** Declarative UI slot contribution registered by a plugin. */
export interface PluginUiSlot {
  slot: PluginSlotKind;
  slotId: string;
  title: string;
  description?: string | null;
  route?: string | null;
  priority: number;
}

/** Versioned storage migration metadata declared by a plugin. */
export interface PluginMigrationInfo {
  version: number;
  name: string;
}

/** Discovery descriptor returned by `GET /api/plugins`. */
export interface PluginDescriptor {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  defaultEnabled: boolean;
  capabilities: string[];
  hooks: string[];
  migrations: PluginMigrationInfo[];
  uiSlots: PluginUiSlot[];
  routePrefix?: string | null;
  settingsSchema?: string | null;
  health: PluginHealthInfo;
}

/** Response envelope returned by `GET /api/plugins`. */
export interface PluginsPage {
  plugins: PluginDescriptor[];
}

/** Live `plugin_event` frame emitted over `GET /api/live` SSE. */
export interface PluginLiveEvent {
  pluginId: string;
  topic: string;
  payload: unknown;
  timestamp: string;
}

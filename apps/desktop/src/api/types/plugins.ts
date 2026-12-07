/** Hosting boundary of a registered microkernel plugin (`ADR 0042` Phase 3). */
export type PluginSource = "builtin" | "external";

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
  source?: PluginSource;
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
  emittedAt: string;
}

/** MCP tool descriptor advertised by an external out-of-process plugin. */
export interface ExternalPluginToolInfo {
  name: string;
  description: string;
  scopes: string[];
}

/** Installed out-of-process external plugin record returned by `/api/plugins/external/*`. */
export interface ExternalPluginRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  endpointUrl: string;
  mcpEndpointUrl?: string | null;
  transport: string;
  declaredCapabilities: string[];
  approvedCapabilities: string[];
  capabilitiesApproved: boolean;
  enabled: boolean;
  hooks: string[];
  uiSlots: PluginUiSlot[];
  tools: ExternalPluginToolInfo[];
  settingsSchema?: string | null;
  config: Record<string, unknown>;
  health: PluginHealthInfo;
  installedAt: string;
  approvedAt?: string | null;
  updatedAt: string;
  lastProbedAt?: string | null;
}

/** Response envelope returned by `GET /api/plugins/external`. */
export interface ExternalPluginsPage {
  plugins: ExternalPluginRecord[];
}

/** Request payload of `POST /api/plugins/external/install`. */
export interface InstallExternalPluginRequest {
  endpointUrl: string;
  mcpEndpointUrl?: string;
  probeOnly?: boolean;
}

/** Response payload of `POST /api/plugins/external/install`. */
export interface InstallExternalPluginResponse {
  installed: boolean;
  plugin: ExternalPluginRecord;
}

/** Request payload of `POST /api/plugins/external/{id}/approve`. */
export interface ApproveExternalPluginRequest {
  capabilities?: string[];
  enable?: boolean;
}

/** Request payload of `PATCH /api/plugins/external/{id}`. */
export interface UpdateExternalPluginRequest {
  enabled?: boolean;
  config?: Record<string, unknown>;
}

/** Response payload of `POST /api/plugins/external/{id}/probe`. */
export interface ProbeExternalPluginResponse {
  plugin: ExternalPluginRecord;
  capabilitiesChanged: boolean;
  reachable: boolean;
  latencyMs: number;
}

/** Response payload of `DELETE /api/plugins/external/{id}`. */
export interface DeleteExternalPluginResponse {
  id: string;
  removed: boolean;
}

/** Supported HTTP methods forwarded through the capability-checked external proxy. */
export type ExternalProxyMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Request payload of `POST /api/plugins/external/{id}/proxy`. */
export interface ExternalPluginProxyRequest {
  method?: ExternalProxyMethod;
  path: string;
  query?: Record<string, string>;
  capability?: string;
  body?: unknown;
}

/** Semantic token tone for safe declarative external UI slot blocks. */
export type ExternalSlotTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface ExternalSlotBadge {
  label: string;
  tone?: ExternalSlotTone;
}

export interface ExternalSlotMetric {
  label: string;
  value: string;
  tone?: ExternalSlotTone;
}

export interface ExternalSlotListItem {
  label: string;
  detail?: string | null;
  badge?: string | null;
  tone?: ExternalSlotTone;
}

export type ExternalSlotBlock =
  | { kind: "text"; text: string; muted?: boolean }
  | { kind: "metrics"; items: ExternalSlotMetric[] }
  | { kind: "list"; title?: string | null; items: ExternalSlotListItem[] }
  | { kind: "badges"; items: ExternalSlotBadge[] }
  | { kind: "notice"; tone: ExternalSlotTone; text: string }
  | {
      kind: "action";
      label: string;
      path: string;
      method?: ExternalProxyMethod;
      capability?: string | null;
      payload?: unknown;
    };

/** Validated declarative JSON payload rendered safely inside `<PluginSlot>`. */
export interface ExternalSlotPayload {
  version: number;
  title?: string | null;
  subtitle?: string | null;
  badge?: ExternalSlotBadge | null;
  blocks: ExternalSlotBlock[];
}

/** Response payload of `POST /api/plugins/external/{id}/proxy`. */
export interface ExternalPluginProxyResponse {
  status: number;
  body: unknown;
  slotPayload?: ExternalSlotPayload | null;
}

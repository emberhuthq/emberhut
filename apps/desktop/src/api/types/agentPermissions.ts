import type { Instant } from "./common.ts";

export type AgentPermissionMode = "full" | "web_and_tools" | "strict" | (string & {});

export type KnownAgentPermissionMode = "full" | "web_and_tools" | "strict";

export interface AgentPermissions {
  mode: AgentPermissionMode;
  cliPermissionMode: string;
  allowedTools: string[];
  overrideMode?: string;
  updatedAt?: Instant | null;
}

export interface AgentPermissionsRequest {
  mode: KnownAgentPermissionMode;
}

export interface PartiesConfigView {
  turnContextEnabled: boolean;
  defaultMaxTurns: number;
  defaultMaxTokens: number;
  defaultModel: string;
}

export interface PartiesConfigUpdateRequest {
  turnContextEnabled?: boolean;
  defaultMaxTurns?: number;
  defaultMaxTokens?: number;
  defaultModel?: string;
}

export interface PartyPresetView {
  presetId: string;
  name: string;
  role: string;
  model: string;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface PartyPresetActionRequest {
  action: "upsert" | "delete";
  presetId?: string;
  name?: string;
  role?: string;
  model?: string;
  color?: string;
}

export interface PartySnapshotItem {
  id: number;
  title: string;
  status: string;
  turns: number;
  maxTurns: number;
  tokens: number;
  cost: number;
  personaCount: number;
}

export interface PartiesCountsView {
  total: number;
  running: number;
  paused: number;
  done: number;
  stopped: number;
  totalTokens: number;
  totalCost: number;
}

export interface PartyActivityView {
  activityId: string;
  partyId: number;
  kind: string;
  title: string;
  detail: string;
  createdAt: number;
}

export interface PartiesActivityResponse {
  activity: PartyActivityView[];
}

export interface PartiesSummaryResponse {
  pluginId: string;
  config: PartiesConfigView;
  counts: PartiesCountsView;
  presetsCount: number;
  activityCount: number;
  contextFramesServed: number;
  turnsObserved: number;
  activeParties: PartySnapshotItem[];
  recentParties: PartySnapshotItem[];
  customPresets: PartyPresetView[];
  recentActivity: PartyActivityView[];
}

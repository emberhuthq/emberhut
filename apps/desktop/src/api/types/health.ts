export interface HealthConfigView {
  turnContextEnabled: boolean;
  autoCloseWalkTasks: boolean;
  stepsTarget: number;
  minWalkMinutes: number;
}

export interface HealthConfigUpdateRequest {
  turnContextEnabled?: boolean;
  autoCloseWalkTasks?: boolean;
  stepsTarget?: number;
  minWalkMinutes?: number;
}

export interface HealthTodaySnapshotView {
  date: string;
  steps: number | null;
  exerciseMin: number | null;
  moveMin: number | null;
  stepsTarget: number;
  openWalkTasks: number;
}

export interface HealthSyncStatusView {
  healthAt: string | null;
  screentimeAt: string | null;
  timeZone: string | null;
  notSentWhy: string | null;
  notSentAt: string | null;
  loggedWalkDays: number;
}

export interface HealthCountsView {
  syncEventsCount: number;
  walkClosuresCount: number;
  contextFramesServed: number;
  taskEventsObserved: number;
}

export interface HealthSyncEventView {
  eventId: string;
  source: string;
  daysSaved: number;
  note: string | null;
  createdAt: number;
}

export interface HealthWalkClosureView {
  closureId: string;
  day: string;
  taskId: number;
  action: string;
  evidence: string;
  createdAt: number;
}

export interface HealthDaysResponse {
  lastSync: string | null;
  days: Record<string, unknown>[];
}

export interface ScreenTimeDaysResponse {
  lastSync: string | null;
  days: Record<string, unknown>[];
}

export interface HealthSyncLogResponse {
  syncEvents: HealthSyncEventView[];
  walkClosures: HealthWalkClosureView[];
}

export interface HealthPluginSummaryResponse {
  pluginId: string;
  config: HealthConfigView;
  today: HealthTodaySnapshotView;
  sync: HealthSyncStatusView;
  counts: HealthCountsView;
  recentSyncEvents: HealthSyncEventView[];
  recentWalkClosures: HealthWalkClosureView[];
}

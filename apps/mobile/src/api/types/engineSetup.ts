/** Setting up Gemini or Claude on a device for the owner (`/api/runners/{machine}/setup-engine`). */

/** The engine: `acp` is Gemini, `claude` is Claude. */
export type EngineName = "acp" | "claude";

export type EngineSetupState = "running" | "ready" | "sign_in" | "failed";

export type EngineSetupStepState = "todo" | "doing" | "done" | "failed" | "skipped";

export interface EngineSetupStep {
  /** `check`, `install`, `configure`, `verify`, `finish`. */
  id: string;
  title: string;
  state: EngineSetupStepState;
  detail?: string | null;
}

export interface EngineSetupJob {
  jobId: string;
  machine: string;
  deviceLabel: string;
  engine: EngineName;
  state: EngineSetupState;
  steps: EngineSetupStep[];
  /** While `sign_in`: where to sign in, in the browser. */
  signInUrl?: string | null;
  /** A plain sentence for the owner: why it failed, or what was done. */
  message?: string | null;
  startedAt: string;
  finishedAt?: string | null;
}

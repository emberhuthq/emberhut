import type { LiveStep } from "./chat";

export interface TouchedFile {
  path: string;
  edited?: boolean;
  added?: number;
  removed?: number;
}

export interface StepDetail {
  files?: TouchedFile[];
  command?: string | null;
  exit?: number | null;
  output?: string | null;
  diff?: string | null;
  cut?: boolean;
}

export interface TraceSummary {
  steps: number;
  files: number;
  added: number;
  removed: number;
  commands: number;
}

export interface MessageTrace {
  message: number;
  summary: TraceSummary;
  steps: LiveStep[];
  cut?: boolean;
  session?: string | null;
}

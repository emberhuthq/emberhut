import { LIVE_STEP_STATUS, type LiveStep } from "@/api";

/** How a step of the working line's trail is marked: ✓ done, ! failed, a pulsing dot while it runs (a newer word too). */
export type StepMark = "done" | "failed" | "running";

export const stepMark = (step: LiveStep): StepMark =>
  step.status === LIVE_STEP_STATUS.done ? "done" : step.status === LIVE_STEP_STATUS.failed ? "failed" : "running";

/** How many steps the working line counts: none until one has ended (a single running step is the line itself). */
export const trailCount = (steps: readonly LiveStep[]): number | null =>
  steps.some((step) => stepMark(step) !== "running") ? steps.length : null;

/** "1 step", "3 steps". */
export const stepsWord = (count: number): string => (count === 1 ? "1 step" : `${count} steps`);

/** What a screen reader hears for one step: its label and where it is. */
export const stepSpoken = (step: LiveStep): string => `${step.label}, ${stepMark(step)}`;

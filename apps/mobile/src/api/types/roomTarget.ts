/**
 * Room execution target (`GET`/`POST /api/rooms/{id}/target`, the state's `roomTarget`): whether the room uses
 * the project's default / server (`"auto"`) or pins a runner hut and folder on it.
 */

export interface PinnedTarget {
  machine: string;
  cwd: string;
  worktree?: boolean;
}

export type RoomTarget = "auto" | PinnedTarget;

export interface TargetBadge {
  label: string;
  machine?: string | null;
  folder?: string | null;
  online: boolean;
  own: boolean;
  waiting?: boolean;
}

export interface TargetHut {
  machine: string;
  label: string;
  online: boolean;
  acp?: boolean;
}

/** A model the room's target can't run, and what can be done about it. */
export interface UnavailableModel {
  model: string;
  /** In plain words: "Gemini isn't set up on Workstation yet". */
  why: string;
  /** The engine the device lacks: `acp` is Gemini, `claude` is Claude. */
  missingEngine?: "acp" | "claude";
  /** The device's id, for setting it up. */
  machine?: string;
  /** The device's name ("Workstation"). */
  deviceLabel?: string;
  /** Ember can set it up on the device itself. */
  canAutoSetup?: boolean;
  /** Another online device that already runs this model. */
  fallbackMachine?: string;
  fallbackLabel?: string;
}

export interface RoomTargetPage {
  room: number;
  target: RoomTarget;
  current: TargetBadge;
  pinnable: boolean;
  why?: string | null;
  huts: TargetHut[];
  unavailable?: UnavailableModel[];
}

export interface RoomTargetChange {
  target?: RoomTarget | null;
  serverOnce?: boolean;
}

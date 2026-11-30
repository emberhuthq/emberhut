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

export interface UnavailableModel {
  model: string;
  why: string;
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

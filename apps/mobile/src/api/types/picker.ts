/**
 * A room's model picker (`GET`/`PUT /api/rooms/{id}/picker`): every provider instance it can run on with its models,
 * each model's options (effort, thinking level) and the instance's access modes; the room's favourites and its current
 * selection. Everything the composer's picker shows comes from here: the apps keep no model or effort list of their own.
 */

import type { AccessMode, Choice, ProviderAuth, ProviderDriver } from "./providers";

/** One option of a model: a select (its `choices`) or a switch. The reasoning option's id is `effort` on every driver. */
export interface ModelOptionSpec {
  kind: "select" | "boolean" | (string & {});
  id: string;
  /** Its heading: "Effort", "Thinking level". */
  label: string;
  role?: "reasoning" | (string & {});
  choices?: Choice[];
  default?: string;
}

/** One model of an instance. */
export interface PickerModel {
  id: string;
  name: string;
  shortName: string;
  isDefault: boolean;
  options?: ModelOptionSpec[];
}

/** One access mode of an instance: whether it may be picked, and why not. */
export interface ModeChoice {
  mode: AccessMode;
  label: string;
  allowed: boolean;
  reason?: string;
}

/** One instance the room can run on. */
export interface PickerInstance {
  id: string;
  driver: ProviderDriver;
  device: string;
  label: string;
  initials: string;
  accent?: string;
  auth: ProviderAuth;
  /** Whether it can answer now; `why` says why not. */
  available: boolean;
  why?: string;
  models: PickerModel[];
  modes: ModeChoice[];
}

/** A model on an instance: what a favourite names. */
export interface ModelKey {
  instanceId: string;
  model: string;
}

/** One option's value in a selection. */
export interface OptionValue {
  id: string;
  value: string;
}

/** What the room runs on: an instance's model, its options and the access mode. */
export interface ModelSelection {
  instanceId: string;
  model: string;
  options: OptionValue[];
  mode?: AccessMode;
}

/** A failover pool entry exposed in the composer picker. */
export interface PickerPool {
  id: string;
  label: string;
  driver: ProviderDriver;
  continuationFamily: string;
  device?: string | null;
  memberIds: string[];
  activeInstanceId?: string | null;
}

/** Server-synced owner preferences shared across Desktop and Mobile (`GET/PUT /api/providers/preferences`). */
export interface ProviderPreferences {
  favorites: ModelKey[];
  modelOrder?: Record<string, string[]>;
  hiddenModels?: ModelKey[];
  defaultChat?: ModelSelection | null;
  defaultTasks?: ModelSelection | null;
}

/** `GET /api/rooms/{id}/picker`. */
export interface PickerPage {
  instances: PickerInstance[];
  pools?: PickerPool[];
  favorites: ModelKey[];
  modelOrder?: Record<string, string[]>;
  hiddenModels?: ModelKey[];
  selection?: ModelSelection | null;
  /** The most an agent may do in this room, whatever is asked. */
  ceiling: AccessMode;
}

/** `PUT /api/rooms/{id}/picker`: a new selection, synced preferences, or start afresh. */
export interface PickerChange {
  selection?: ModelSelection;
  favorites?: ModelKey[];
  modelOrder?: Record<string, string[]>;
  hiddenModels?: ModelKey[];
  startAfresh?: boolean;
}

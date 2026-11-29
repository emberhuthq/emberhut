/**
 * The ember's model: what thinks for it in every room (the default), and a room's own choice over it
 * (`GET`/`POST /api/ember/model`, the state's `emberModel`). A change applies from the room's next message.
 */

/** Who runs a model. */
export type ModelProvider = "claude" | "gemini";

/** A model to think with; `account`: the account or plan it runs on (none: the provider's usual one). */
export interface ModelChoice {
  provider: ModelProvider;
  /** The model's id, one of the options' (`claude-opus-5-5`). */
  model: string;
  account?: string | null;
}

/** A model that can be chosen. */
export interface ModelOption {
  provider: ModelProvider;
  model: string;
  /** Its name for people ("Claude Opus 5.5"). */
  label: string;
  /** The accounts or plans it can run on, in the order they are tried. */
  accounts: string[];
  /** Whether it can answer now. */
  available: boolean;
  /** Why not, in one plain line, when it can't. */
  why?: string | null;
}

/** One room's model. */
export interface RoomModel {
  room: number;
  name: string;
  /** The room's own choice; none: the default. */
  own?: ModelChoice | null;
  /** What answers in it now: its own choice, or the default. */
  current: ModelChoice;
  /** That model's name for people. */
  label: string;
}

/** `GET /api/ember/model` (and `POST`'s answer): the default, the models to choose from, every room's. */
export interface EmberModel {
  default: ModelChoice;
  /** The default's name for people. */
  label: string;
  options: ModelOption[];
  /** Every room's, in the rooms' order. */
  rooms: RoomModel[];
}

/** `POST /api/ember/model`: a new default (no `room`), or a room's own; a room with `choice: null` goes back to the default. */
export interface EmberModelChange {
  room?: number;
  choice: ModelChoice | null;
}

/** The open room's model, as its header shows it (the state's `emberModel`). */
export interface ModelBadge {
  provider: ModelProvider;
  model: string;
  label: string;
  /** The room chose it; false: the default. */
  own: boolean;
  /** Whether it can answer now. */
  available: boolean;
}

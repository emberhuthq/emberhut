/**
 * Focus: what keeps track of what each room is working on (`GET`/`PUT /api/plugins/focus/config`, and the `extraction`
 * status in `GET /api/plugins/focus/state` and `/summary`). How it reads messages is the Built-in AI setting's
 * (`./builtinAi.ts`); here it is only on or off.
 */

/** How Focus reads messages, as it is now. `llm_structured` is an older server's name for a custom endpoint. */
export type FocusExtractionMode = "auto_lite" | "perceive_local" | "custom_endpoint" | "llm_structured" | "manual_and_tasks_only";

/** How the owner picked for Focus to read messages. */
export type FocusReadingMode = "auto_lite" | "perceive_local" | "custom_endpoint" | "manual_and_tasks_only";

export interface FocusExtractionStatusView {
  /** Whether Focus is on. */
  enabled: boolean;
  /** What is in effect now. */
  mode: FocusExtractionMode;
  /** What the owner picked; absent from older servers. */
  configuredMode?: FocusReadingMode;
  /** `Ember Lite`, `Local on this device`, `Your own model`, `Manual only`, or `Off` when Focus is off. */
  label: string;
  /** Why what is in effect isn't what was picked, in plain words. */
  hint?: string | null;
  perceiveReady: boolean;
  structuredConfigured: boolean;
  abstainedTurns: number;
  lastAbstainReason?: string | null;
}

export interface FocusConfigView {
  enabled: boolean;
  status: FocusExtractionStatusView;
}

export interface FocusConfigUpdate {
  enabled: boolean;
}

/** `PUT /api/account/lite-token`'s answer. */
export interface LiteTokenReply {
  signedIn: boolean;
}

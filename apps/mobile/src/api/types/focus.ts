/**
 * Focus: what keeps track of what each room is working on (`GET`/`PUT /api/plugins/focus/config`, `POST
 * /api/plugins/focus/test`, and the `extraction` status in `GET /api/plugins/focus/state` and `/summary`).
 */

/** How Focus reads messages, as it is now. `llm_structured` is an older server's name for a custom endpoint. */
export type FocusExtractionMode = "auto_lite" | "perceive_local" | "custom_endpoint" | "llm_structured" | "manual_and_tasks_only";

/** How the owner picked for Focus to read messages. */
export type FocusReadingMode = "auto_lite" | "perceive_local" | "custom_endpoint" | "manual_and_tasks_only";

export interface FocusExtractionStatusView {
  /** What is in effect now. */
  mode: FocusExtractionMode;
  /** What the owner picked; absent from older servers. */
  configuredMode?: FocusReadingMode;
  /** `Auto · Ember Lite`, `Local · Perceive`, `Custom model`, `Tasks & Manual`. */
  label: string;
  /** Why what is in effect isn't what was picked, in plain words. */
  hint?: string | null;
  perceiveReady: boolean;
  structuredConfigured: boolean;
  abstainedTurns: number;
  lastAbstainReason?: string | null;
}

export interface FocusConfigView {
  mode: FocusReadingMode;
  liteUrl: string;
  /** The server holds a fresh sign-in token for Ember Lite. */
  signedIn: boolean;
  customUrl?: string | null;
  customModel?: string | null;
  /** A key is saved; the key itself never comes back. */
  customKeySaved: boolean;
  /** The server was started with its own settings for this. */
  setByServer: boolean;
  perceiveReady: boolean;
  status: FocusExtractionStatusView;
}

export interface FocusConfigUpdate {
  mode: FocusReadingMode;
  customUrl?: string | null;
  customModel?: string | null;
  /** Write-only. */
  customKey?: string | null;
  clearCustomKey?: boolean;
}

export interface FocusTestResult {
  ok: boolean;
  mode: FocusReadingMode;
  /** A plain sentence: "Ember Lite read a sample message in 840 ms." */
  message: string;
  latencyMs?: number | null;
}

/** `PUT /api/account/lite-token`'s answer. */
export interface LiteTokenReply {
  signedIn: boolean;
}

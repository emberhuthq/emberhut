/**
 * Built-in AI & Privacy: the one setting for how OpenSecond's built-in services (Focus, Memory, Guided Setup) run
 * (`GET`/`PUT /api/settings/builtin-ai`, `POST /api/settings/builtin-ai/test`).
 */

/** Ember Lite, the model on this device, a model of your own, or none at all. */
export type BuiltinAiMode = "ember_lite" | "local" | "custom" | "off";

export interface BuiltinAiView {
  /** What the owner picked (`ember_lite` until they pick another). */
  mode: BuiltinAiMode;
  /** What runs now: `off` while Ember Lite has no sign-in yet, say. */
  inEffect: BuiltinAiMode;
  /** Why what runs isn't what was picked, in plain words. */
  hint?: string | null;
  liteUrl: string;
  /** The server holds a fresh sign-in token for Ember Lite. */
  signedIn: boolean;
  /** The model on this device is calibrated. */
  localReady: boolean;
  customUrl?: string | null;
  customModel?: string | null;
  /** A key is saved; the key itself never comes back. */
  customKeySaved: boolean;
  /** The server was started with its own model settings. */
  setByServer: boolean;
}

export interface BuiltinAiUpdate {
  mode: BuiltinAiMode;
  customUrl?: string | null;
  customModel?: string | null;
  /** Write-only. */
  customKey?: string | null;
  clearCustomKey?: boolean;
}

export interface BuiltinAiTestResult {
  ok: boolean;
  mode: BuiltinAiMode;
  /** A plain sentence: "Ember Lite read a sample message in 840 ms." */
  message: string;
  latencyMs?: number | null;
}

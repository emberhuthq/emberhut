/** `GET/PUT /api/settings/builtin-ai`: how the built-in services (Focus, Memory, Guided Setup) run. */
export type BuiltinAiMode = "ember_lite" | "local" | "custom" | "off";

export interface BuiltinAiView {
  /** The owner's choice (default `ember_lite`). */
  mode: BuiltinAiMode;
  /** What runs now (e.g. `off` while Ember Lite has no sign-in yet). */
  inEffect: BuiltinAiMode;
  /** Plain reason when `inEffect` differs from `mode`. */
  hint?: string | null;
  liteUrl: string;
  signedIn: boolean;
  /** The on-device model is calibrated. */
  localReady: boolean;
  customUrl?: string | null;
  customModel?: string | null;
  /** A key is saved (the key itself is never returned). */
  customKeySaved: boolean;
  /** The server was started with its own model flags, so this can't be changed here. */
  setByServer: boolean;
}

export interface BuiltinAiUpdate {
  mode: BuiltinAiMode;
  customUrl?: string | null;
  customModel?: string | null;
  /** Write-only; never returned. */
  customKey?: string | null;
  clearCustomKey?: boolean;
}

/** `POST /api/settings/builtin-ai/test`. */
export interface BuiltinAiTestResult {
  ok: boolean;
  mode: BuiltinAiMode;
  message: string;
  latencyMs?: number | null;
}

// Dependency-free Ember Lite endpoint & model configuration, readable from both app.config.ts and the runtime bundle.

/** Default stateless Ember Lite completions endpoint. */
export const DEFAULT_OPENSECOND_LITE_URL = "https://lite.opensecond.ai/v1/chat/completions";

/** Model identifier sent to the Ember Lite completions endpoint. */
export const EMBER_LITE_MODEL = "ember-lite";

export type LiteUrlCheck = { ok: true; url: string } | { ok: false; error: string };

/** Validates an optional Ember Lite URL override; unset or blank resolves to the default endpoint. */
export function checkLiteUrl(raw: string | undefined): LiteUrlCheck {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return { ok: true, url: DEFAULT_OPENSECOND_LITE_URL };
  if (/\s/.test(trimmed)) return { ok: false, error: "OPENSECOND_LITE_URL must not contain whitespace." };
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    return { ok: false, error: "OPENSECOND_LITE_URL must be an http:// or https:// URL." };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, error: "OPENSECOND_LITE_URL must be an http:// or https:// URL." };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: "OPENSECOND_LITE_URL is not a valid URL." };
  }
}

export interface LiteUrlEnv {
  publicUrl?: string;
  liteUrl?: string;
  extraUrl?: string;
}

/** Resolves the configured Ember Lite completions URL in priority order: EXPO_PUBLIC_ -> OPENSECOND_LITE_URL -> extra -> default. */
export function resolveLiteUrl(env: LiteUrlEnv): string {
  for (const candidate of [env.publicUrl, env.liteUrl, env.extraUrl]) {
    const trimmed = candidate?.trim() ?? "";
    if (trimmed === "") continue;
    const checked = checkLiteUrl(trimmed);
    if (checked.ok) return checked.url;
  }
  return DEFAULT_OPENSECOND_LITE_URL;
}

/** Configured Ember Lite URL in this build, defaulting to https://lite.opensecond.ai/v1/chat/completions. */
export const liteUrl = resolveLiteUrl({
  publicUrl: process.env.EXPO_PUBLIC_OPENSECOND_LITE_URL,
  liteUrl: process.env.OPENSECOND_LITE_URL,
});

const DEEP_LINK_SCHEME = "opensecond://";
const OAUTH_CALLBACK_PREFIX = "opensecond://oauth/callback";

/** Normalizes an incoming `opensecond://` deep-link argument (trims whitespace and matching quotes). */
export function normalizeDeepLinkUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned.toLowerCase().startsWith(DEEP_LINK_SCHEME)) {
    return null;
  }
  return cleaned;
}

/** Extracts the first `opensecond://` URI from a process argv array (Windows/Linux cold launch or second-instance). */
export function extractDeepLinkFromArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    const normalized = normalizeDeepLinkUrl(arg);
    if (normalized) return normalized;
  }
  return null;
}

/** Returns true when `url` is an OAuth PKCE callback meant for Electron's AccountAuthManager. */
export function isOAuthCallbackDeepLink(url: string): boolean {
  return url.toLowerCase().startsWith(OAUTH_CALLBACK_PREFIX);
}

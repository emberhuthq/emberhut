function serverKey(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/**
 * The servers the app tries on start, in order: the one the person last opened (so a remote Home stays open across
 * restarts instead of the app falling back to this computer's own server), then this computer's server, then the rest.
 */
export function startupServerOrder(
  lastServer: string | null | undefined,
  hutUrl: string | null | undefined,
  saved: readonly string[],
): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  for (const url of [lastServer, hutUrl, ...saved]) {
    if (!url || !url.trim()) continue;
    const key = serverKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    order.push(url);
  }
  return order;
}

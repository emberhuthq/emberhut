import { useEffect } from "react";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

const RESEND_MS = 4 * 60_000;

/**
 * Hands the connected hut the account sign-in token so Focus can read with Ember Lite: on connect, when the
 * sign-in changes and every few minutes, and `null` once after sign-out. The token stays in memory (the client
 * also sends it with each turn); failures are silent.
 */
export function useLiteTokenForwarding(): void {
  const client = useWorkspace((s) => s.getClient());
  const connected = useWorkspace((s) => s.connectionMode === "live" || s.connectionMode === "fallback");

  useEffect(() => {
    const bridge = getDesktopBridge();
    const getToken = bridge.account.getAccessToken;
    if (!client || !connected || !getToken) return undefined;
    let stopped = false;
    let sent: string | null = null;
    let phase: string | null = null;

    const push = async () => {
      const token = await getToken().catch(() => null);
      if (stopped) return;
      client.setLiteToken(token);
      if (!token && !sent) return;
      sent = token;
      await client.putLiteToken(token);
    };

    push().catch(() => undefined);
    const timer = setInterval(() => {
      push().catch(() => undefined);
    }, RESEND_MS);
    const unsubscribe = bridge.account.onChange((next) => {
      if (next.phase === phase) return;
      phase = next.phase;
      push().catch(() => undefined);
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      unsubscribe();
    };
  }, [client, connected]);
}

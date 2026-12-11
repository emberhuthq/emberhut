import { useCallback, useEffect, useRef, useState } from "react";
import { OpenSecondApiClient } from "@/api/client.ts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Icon,
  Input,
  Surface,
  useToast,
} from "@/design-system/index.ts";
import { AccountSignInPanel } from "@/features/account/AccountSignInPanel.tsx";
import { pairHomeByCode } from "@/features/account/openHome.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { relayUrlMachineId } from "@/shared/sealedHome.ts";
import type { HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { EmberMark } from "@/ui/EmberMark.tsx";
import type { AppRoute } from "./TitleBar.tsx";

export interface ConnectScreenProps {
  initialServerUrl: string;
  hutStatus: HutStatusSnapshot | null;
  onStartHut: () => Promise<HutStatusSnapshot>;
  onStopHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (session: SessionTokens) => Promise<void>;
  onConnected: (serverUrl: string, session: SessionTokens | null) => void;
  onNavigateRoute: (route: AppRoute) => void;
  onStartOnboarding?: () => void;
}

function extractPairCode(input: string): string {
  const trimmed = input.trim();
  const hashIndex = trimmed.indexOf("#");
  if (hashIndex >= 0) {
    const params = new URLSearchParams(trimmed.slice(hashIndex + 1));
    const code = params.get("code");
    if (code) return code.trim();
  }
  return trimmed;
}

/** Local computer connection and optional remote Home device pairing screen. */
export function ConnectScreen({
  initialServerUrl,
  hutStatus,
  onStartHut,
  onStopHut,
  onMintLocalPairCode,
  onSaveSession,
  onConnected,
  onNavigateRoute,
  onStartOnboarding,
}: ConnectScreenProps) {
  const { pushToast } = useToast();
  const [localStatus, setLocalStatus] = useState<HutStatusSnapshot | null>(hutStatus);
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [pairCode, setPairCode] = useState("");
  const [probing, setProbing] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [hutBusy, setHutBusy] = useState(false);
  const [connectingLocal, setConnectingLocal] = useState(false);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const autoStartRef = useRef(false);

  useEffect(() => {
    setLocalStatus(hutStatus);
    if (hutStatus?.url) {
      setServerUrl(hutStatus.url);
    }
  }, [hutStatus]);

  const effectiveStatus = localStatus ?? hutStatus;

  const startLocalServer = useCallback(
    async (silent: boolean) => {
      setHutBusy(true);
      if (!silent) setErrorMessage(null);
      try {
        const next = await onStartHut();
        setLocalStatus(next);
        if (next.url) {
          setServerUrl(next.url);
          if (!silent) {
            setStatusMessage(`Local server running at ${next.url}`);
          }
        } else if (!silent && next.error) {
          setErrorMessage(next.error);
        }
        return next;
      } catch (err) {
        if (!silent) {
          setErrorMessage(err instanceof Error ? err.message : "Could not start on this computer.");
        }
        return null;
      } finally {
        setHutBusy(false);
      }
    },
    [onStartHut],
  );

  useEffect(() => {
    if (autoStartRef.current) return;
    if (!effectiveStatus?.available || effectiveStatus.running) return;
    autoStartRef.current = true;
    startLocalServer(true).catch(() => undefined);
  }, [effectiveStatus?.available, effectiveStatus?.running, startLocalServer]);

  const handleContinueOnThisComputer = async () => {
    setConnectingLocal(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      let targetUrl = effectiveStatus?.url ?? null;
      if (!effectiveStatus?.running || !targetUrl) {
        const started = await startLocalServer(false);
        targetUrl = started?.url ?? null;
        if (!started?.running || !targetUrl) {
          throw new Error(started?.error || "Could not start the local server on this computer.");
        }
      }
      const code = await onMintLocalPairCode();
      const client = new OpenSecondApiClient({ baseUrl: targetUrl });
      const reply = await client.pair({ code, name: "OpenSecond Desktop (Electron)", model: "desktop" });
      if (!reply.ok || !reply.access) {
        throw new Error(reply.error || "Could not sign in to this computer.");
      }
      const session: SessionTokens = {
        serverUrl: targetUrl.replace(/\/+$/, ""),
        accessToken: reply.access,
        refreshToken: reply.refresh ?? undefined,
        deviceId: reply.device ?? undefined,
        expires: reply.expires ?? undefined,
        machineId: reply.machine?.id,
        pairedAt: new Date().toISOString(),
      };
      await onSaveSession(session);
      pushToast({ title: "Connected on this computer", tone: "success" });
      onConnected(session.serverUrl, session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not connect on this computer.");
    } finally {
      setConnectingLocal(false);
    }
  };

  const handleProbe = async () => {
    setProbing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const client = new OpenSecondApiClient({ baseUrl: serverUrl });
      const health = await client.health();
      if (!health.ok) throw new Error("Server answered without ok: true");
      const auth = await client.authStatus();
      setStatusMessage(`Server healthy (${auth.mode} auth mode).`);
      if (auth.mode === "report") {
        onConnected(serverUrl, null);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not reach server");
    } finally {
      setProbing(false);
    }
  };

  const handlePair = async () => {
    const code = extractPairCode(pairCode);
    if (!code) {
      setErrorMessage("Enter a pairing code (ABCD-EFGH) or paste a pairing link.");
      return;
    }
    setPairing(true);
    setErrorMessage(null);
    try {
      // A Home's sealed relay address: pair over its encrypted session (the main process keeps the session).
      if (relayUrlMachineId(serverUrl)) {
        const sealed = await pairHomeByCode(serverUrl.trim(), code, getDesktopBridge());
        pushToast({ title: "Connected to your Home device", tone: "success" });
        onConnected(sealed.serverUrl, sealed);
        return;
      }
      const client = new OpenSecondApiClient({ baseUrl: serverUrl });
      const reply = await client.pair({ code, name: "OpenSecond Desktop (Electron)", model: "desktop" });
      if (!reply.ok || !reply.access) {
        throw new Error(reply.error || "Pairing rejected");
      }
      const session: SessionTokens = {
        serverUrl: serverUrl.replace(/\/+$/, ""),
        accessToken: reply.access,
        refreshToken: reply.refresh ?? undefined,
        deviceId: reply.device ?? undefined,
        expires: reply.expires ?? undefined,
        machineId: reply.machine?.id,
        pairedAt: new Date().toISOString(),
      };
      await onSaveSession(session);
      pushToast({ title: "Connected to your Home device", tone: "success" });
      onConnected(session.serverUrl, session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Pairing failed");
    } finally {
      setPairing(false);
    }
  };

  const handleLocalStop = async () => {
    setHutBusy(true);
    try {
      const next = await onStopHut();
      setLocalStatus(next);
      setStatusMessage("Stopped on this computer.");
    } finally {
      setHutBusy(false);
    }
  };

  const handleMintCode = async () => {
    try {
      const code = await onMintLocalPairCode();
      setPairCode(code);
      setStatusMessage("Generated a one-time pairing code for this computer.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not generate pairing code");
    }
  };

  const localBadgeTone = effectiveStatus?.running ? "success" : hutBusy ? "info" : effectiveStatus?.available ? "info" : "neutral";
  const localBadgeLabel = effectiveStatus?.running
    ? "Running"
    : hutBusy
      ? "Starting…"
      : effectiveStatus?.available
        ? "Ready"
        : "Not installed locally";

  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto bg-[var(--eh-bg)] px-6 py-10">
      <div className="flex w-full max-w-[480px] flex-col gap-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <EmberMark variant="welcome" size={56} state={hutBusy || effectiveStatus?.running ? "working" : "idle"} alt="OpenSecond" />
          <div>
            <h1 className="text-page-title font-bold tracking-[-0.02em] text-[var(--eh-text)]">Ready on this computer</h1>
            <p className="mt-1 text-list text-[var(--eh-text-muted)]">
              Your private assistant workspace runs locally with zero setup required.
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>This computer</CardTitle>
              <CardDescription>Runs privately on this computer — your conversations, memory, and local tools stay here.</CardDescription>
            </div>
            <Badge tone={localBadgeTone} dot>
              {localBadgeLabel}
            </Badge>
          </CardHeader>
          <CardBody className="flex flex-col gap-3">
            <Surface elevation="raised" padding="sm" className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Icon name="laptop" className="h-4 w-4 shrink-0 text-[var(--eh-text-muted)]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="truncate font-mono text-caption font-medium text-[var(--eh-text)]">
                    {effectiveStatus?.url ?? "127.0.0.1:18990"}
                  </div>
                  <div className="truncate text-caption text-[var(--eh-text-faint)]">
                    {effectiveStatus?.running
                      ? "Local server is running and ready"
                      : hutBusy
                        ? "Starting local server automatically…"
                        : effectiveStatus?.available
                          ? "Ready to start automatically on this computer"
                          : "Connect to your Home device below"}
                  </div>
                </div>
              </div>
              {effectiveStatus?.running && (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={hutBusy}
                  onClick={() => {
                    handleLocalStop().catch(() => undefined);
                  }}
                  iconLeft={<Icon name="square" className="h-3 w-3" />}
                >
                  Stop
                </Button>
              )}
            </Surface>

            <Button
              size="lg"
              variant="primary"
              data-testid="connect-local-primary"
              disabled={!effectiveStatus?.available && !effectiveStatus?.running}
              loading={connectingLocal || hutBusy}
              iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
              onClick={() => {
                handleContinueOnThisComputer().catch(() => undefined);
              }}
            >
              {effectiveStatus?.running ? "Continue on this computer" : "Start on this computer"}
            </Button>

            {statusMessage && (
              <div className="flex items-center gap-2 rounded-[var(--eh-radius-md)] bg-[var(--eh-success-soft)] px-3 py-2 text-caption text-[var(--eh-success-text)]">
                <Icon name="check-circle" className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{statusMessage}</span>
              </div>
            )}

            {errorMessage && (
              <div className="rounded-[var(--eh-radius-md)] bg-[var(--eh-danger-soft)] px-3 py-2 text-caption text-[var(--eh-danger-text)]">
                {errorMessage}
              </div>
            )}
          </CardBody>
          <CardFooter className="flex-wrap justify-between gap-2">
            <Button size="sm" variant="ghost" onClick={() => onNavigateRoute("workspace")}>
              Return to Workspace
            </Button>
            {onStartOnboarding && (
              <Button size="sm" variant="secondary" onClick={onStartOnboarding}>
                Setup Guide
              </Button>
            )}
          </CardFooter>
        </Card>

        <div className="flex flex-col gap-3">
          <button
            type="button"
            data-testid="connect-remote-disclosure-toggle"
            aria-expanded={remoteOpen}
            onClick={() => setRemoteOpen((open) => !open)}
            className="flex items-center justify-center gap-1.5 self-center rounded-[var(--eh-radius-sm)] px-2.5 py-1 text-caption font-medium text-[var(--eh-text-muted)] transition-colors hover:text-[var(--eh-text)]"
          >
            <Icon name={remoteOpen ? "chevron-down" : "chevron-right"} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Connect to an existing or remote server</span>
          </button>

          {remoteOpen && (
            <div data-testid="connect-remote-disclosure-panel" className="flex flex-col gap-4">
              <Card>
                <CardBody className="flex flex-col gap-3 py-4">
                  <p className="text-caption text-[var(--eh-text-muted)]">
                    Already have OpenSecond running on your Home device or another server? Enter its address and a one-time pairing code.
                  </p>

                  <div className="flex items-end gap-2">
                    <Input
                      label="Server address"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      monospace
                      placeholder="http://127.0.0.1:18990"
                    />
                    <Button
                      size="lg"
                      variant="secondary"
                      loading={probing}
                      onClick={() => {
                        handleProbe().catch(() => undefined);
                      }}
                      iconLeft={<Icon name="refresh" className="h-3.5 w-3.5" />}
                    >
                      Check
                    </Button>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-end gap-2">
                      <Input
                        label="Pairing code or link"
                        value={pairCode}
                        onChange={(e) => setPairCode(e.target.value)}
                        monospace
                        placeholder="ABCD-EFGH"
                      />
                      <Button
                        size="lg"
                        variant="primary"
                        loading={pairing}
                        onClick={() => {
                          handlePair().catch(() => undefined);
                        }}
                      >
                        Connect
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-caption text-[var(--eh-text-muted)]">
                        Get a pairing code in Settings › Devices on your Home device.
                      </p>
                      {effectiveStatus?.running && (
                        <Button
                          size="sm"
                          variant="subtle"
                          onClick={() => {
                            handleMintCode().catch(() => undefined);
                          }}
                          iconLeft={<Icon name="key" className="h-3.5 w-3.5" />}
                        >
                          Generate code for this computer
                        </Button>
                      )}
                    </div>
                  </div>
                </CardBody>
              </Card>

              <AccountSignInPanel
                variant="connect"
                activeServerUrl={serverUrl}
                onOpenSession={(session) => onConnected(session.serverUrl, session)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

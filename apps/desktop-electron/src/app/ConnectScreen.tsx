import { CheckCircle2, KeyRound, Play, RefreshCw, Server, Square } from "lucide-react";
import { useState } from "react";
import { EmberhutApiClient } from "@/api/client.ts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  LivingEmberMark,
  Surface,
  useToast,
} from "@/design-system/index.ts";
import type { HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { AccountSignInPanel } from "@/features/account/AccountSignInPanel.tsx";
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

/** Server connection, local hut sidecar control, and pairing screen. */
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
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [pairCode, setPairCode] = useState("");
  const [probing, setProbing] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [hutBusy, setHutBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleProbe = async () => {
    setProbing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const client = new EmberhutApiClient({ baseUrl: serverUrl });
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
      const client = new EmberhutApiClient({ baseUrl: serverUrl });
      const reply = await client.pair({ code, name: "Emberhut Desktop (Electron)", model: "desktop" });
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
      pushToast({ title: "Paired with Emberhut server", tone: "success" });
      onConnected(session.serverUrl, session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Pairing failed");
    } finally {
      setPairing(false);
    }
  };

  const handleHutStart = async () => {
    setHutBusy(true);
    setErrorMessage(null);
    try {
      const next = await onStartHut();
      if (next.url) {
        setServerUrl(next.url);
        setStatusMessage(`Local hut listening on ${next.url}`);
      } else if (next.error) {
        setErrorMessage(next.error);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to start local hut");
    } finally {
      setHutBusy(false);
    }
  };

  const handleHutStop = async () => {
    setHutBusy(true);
    try {
      await onStopHut();
      setStatusMessage("Local hut drained and stopped cleanly.");
    } finally {
      setHutBusy(false);
    }
  };

  const handleMintCode = async () => {
    try {
      const code = await onMintLocalPairCode();
      setPairCode(code);
      setStatusMessage("Generated one-time pairing code from local hut.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not generate pairing code");
    }
  };

  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto bg-[var(--eh-bg)] px-6 py-10">
      <div className="flex w-full max-w-[480px] flex-col gap-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <LivingEmberMark size={64} state={hutStatus?.running ? "working" : "idle"} alt="Emberhut" />
          <div>
            <h1 className="text-[22px] font-bold tracking-[-0.025em] text-[var(--eh-text)]">Sign in to Emberhut</h1>
            <p className="mt-1 text-[13px] text-[var(--eh-text-muted)]">
              Connect to your local Rust hut sidecar or pair with an existing Emberhut server.
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Local Hut Sidecar</CardTitle>
              <CardDescription>Runs emberhut-server locally with SQLite, Recall, and clean SIGTERM shutdown.</CardDescription>
            </div>
            <Badge tone={hutStatus?.running ? "success" : hutStatus?.available ? "info" : "neutral"} dot>
              {hutStatus?.running ? "Running" : hutStatus?.available ? "Ready" : "External"}
            </Badge>
          </CardHeader>
          <CardBody className="flex flex-col gap-3">
            <Surface elevation="raised" padding="sm" className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Server className="h-4 w-4 shrink-0 text-[var(--eh-text-muted)]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12px] font-medium text-[var(--eh-text)]">
                    {hutStatus?.url ?? "127.0.0.1:18990"}
                  </div>
                  <div className="truncate text-[11.5px] text-[var(--eh-text-faint)]">
                    {hutStatus?.binaryPath
                      ? "Bundled server binary detected"
                      : "Start locally in Electron or connect to an existing server"}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {hutStatus?.running ? (
                  <>
                    <Button
                      size="sm"
                      variant="subtle"
                      onClick={() => {
                        handleMintCode().catch(() => undefined);
                      }}
                      iconLeft={<KeyRound className="h-3.5 w-3.5" />}
                    >
                      Mint Code
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={hutBusy}
                      onClick={() => {
                        handleHutStop().catch(() => undefined);
                      }}
                      iconLeft={<Square className="h-3 w-3" />}
                    >
                      Stop
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!hutStatus?.available}
                    loading={hutBusy}
                    onClick={() => {
                      handleHutStart().catch(() => undefined);
                    }}
                    iconLeft={<Play className="h-3.5 w-3.5" />}
                  >
                    Start Hut
                  </Button>
                )}
              </div>
            </Surface>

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
                iconLeft={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Probe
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
                  Sign in
                </Button>
              </div>
              <p className="text-[12px] text-[var(--eh-text-muted)]">Get a code in Settings › Devices or via emberhut-server pair.</p>
            </div>

            {statusMessage && (
              <div className="flex items-center gap-2 rounded-[8px] bg-[var(--eh-success-soft)] px-3 py-2 text-[12.5px] text-[var(--eh-success-text)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{statusMessage}</span>
              </div>
            )}

            {errorMessage && (
              <div className="rounded-[8px] bg-[var(--eh-danger-soft)] px-3 py-2 text-[12.5px] text-[var(--eh-danger-text)]">
                {errorMessage}
              </div>
            )}
          </CardBody>
          <CardFooter className="flex-wrap justify-between gap-2">
            <Button size="sm" variant="ghost" onClick={() => onNavigateRoute("workspace")}>
              Return to Workspace
            </Button>
            <div className="flex items-center gap-2">
              {onStartOnboarding && (
                <Button size="sm" variant="secondary" onClick={onStartOnboarding}>
                  Setup Wizard
                </Button>
              )}
            </div>
          </CardFooter>
        </Card>

        <AccountSignInPanel
          variant="connect"
          activeServerUrl={serverUrl}
          onSelectServerUrl={(url) => {
            setServerUrl(url);
            setStatusMessage(`Selected hut ${url}. Click Probe or sign in with a pairing code.`);
          }}
        />
      </div>
    </div>
  );
}

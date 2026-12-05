import { useEffect, useState } from "react";
import { cloudAccountApi, relayConnectHint } from "@/api/account.ts";
import { EmberhutApiClient } from "@/api/client.ts";
import type { ClaudeCliStatus, ProviderKind } from "@/api/types.ts";
import type { ThemePage } from "@/design-system/theme/types.ts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  Input,
  LivingEmberMark,
  SegmentedControl,
  Select,
  cn,
  useTheme,
  useToast,
  Icon,
} from "@/design-system/index.ts";
import { AccountSignInPanel } from "@/features/account/AccountSignInPanel.tsx";
import { ClaudeSubscriptionCard } from "@/features/onboarding/ClaudeSubscriptionCard.tsx";
import { API_PROVIDER_CATALOG, buildProviderRequest, getProviderMeta } from "@/features/onboarding/providerCatalog.ts";
import { QrMatrixSvg } from "@/features/settings/QrMatrixSvg.tsx";
import type { AccountAuthState, HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface OnboardingFlowProps {
  onStartHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: SessionTokens) => Promise<void>;
  onSyncServerTheme: (page: ThemePage) => void;
}

const STEPS = [
  { id: 0, badge: "Optional", title: "Account", subtitle: "Sign in or skip" },
  { id: 1, badge: "Step 1", title: "Hut", subtitle: "Central Hut or Remote Client" },
  { id: 2, badge: "Step 2", title: "Model", subtitle: "Verify assistant provider" },
  { id: 3, badge: "Step 3", title: "Reach", subtitle: "Connect another device" },
  { id: 4, badge: "Step 4", title: "Ready", subtitle: "Personalize and start chatting" },
] as const;

/** Multi-step first-run onboarding wizard with optional Account step (`0. Account -> 1. Hut -> 2. Model -> 3. Reach -> 4. Ready`). */
export function OnboardingFlow({ onStartHut, onMintLocalPairCode, onSaveSession, onSyncServerTheme }: OnboardingFlowProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const { choice, presets, setPreset, setAppearance } = useTheme();
  const hutStatus = useWorkspace((s) => s.hutStatus);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [step, setStep] = useState<number>(0);
  const [accountAuth, setAccountAuth] = useState<AccountAuthState | null>(null);
  const [hutChoice, setHutChoice] = useState<"local" | "remote" | "cloud">("local");
  const [remoteUrl, setRemoteUrl] = useState("http://127.0.0.1:18990");
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [connectingHut, setConnectingHut] = useState(false);
  const [hutPaired, setHutPaired] = useState<boolean>(connectionMode === "live");
  const [cloudWaitlistJoined, setCloudWaitlistJoined] = useState(false);

  const [authChoice, setAuthChoice] = useState<"subscription" | "api_key">("subscription");
  const [provider, setProvider] = useState<ProviderKind>("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [claudeBinaryPath, setClaudeBinaryPath] = useState("");
  const [claudeConfigDir, setClaudeConfigDir] = useState("");
  const [claudeStatus, setClaudeStatus] = useState<ClaudeCliStatus | null>(null);
  const [testingModel, setTestingModel] = useState(false);
  const [modelVerified, setModelVerified] = useState(false);

  const [mobilePairCode, setMobilePairCode] = useState<string>(() => (connectionMode === "preview" ? "PAIR-2048" : ""));
  const [emberName, setEmberName] = useState("Ember");

  const activeEndpointUrl = store.getState().activeUrl ?? hutStatus?.url ?? remoteUrl.trim();
  const accountSignedIn = Boolean(accountAuth?.phase === "signed_in" && accountAuth.activeAccount);

  useEffect(() => {
    let active = true;
    let receivedLiveEvent = false;
    const unsub = cloudAccountApi.onChange((next) => {
      receivedLiveEvent = true;
      if (active) setAccountAuth(next);
    });
    cloudAccountApi
      .getStatus()
      .then((initial) => {
        if (active && !receivedLiveEvent) setAccountAuth(initial);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const refreshPairingCode = async () => {
    const client = store.getState().getClient();
    if (client && connectionMode !== "preview") {
      try {
        const res = await client.mintPairingCode();
        setMobilePairCode(res.code);
        return;
      } catch (err) {
        pushToast({ title: err instanceof Error ? err.message : "Could not mint pairing code", tone: "danger" });
        return;
      }
    }
    try {
      const code = await onMintLocalPairCode();
      setMobilePairCode(code);
    } catch (err) {
      if (connectionMode === "preview") {
        setMobilePairCode("PAIR-2048");
      } else {
        pushToast({ title: err instanceof Error ? err.message : "Could not mint pairing code", tone: "danger" });
      }
    }
  };

  useEffect(() => {
    if (step !== 3 || mobilePairCode || connectionMode === "preview") return;
    refreshPairingCode().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads pairing code once when entering Step 3
  }, [step, connectionMode]);

  const handleStartLocalHut = async () => {
    setConnectingHut(true);
    try {
      const status = await onStartHut();
      store.getState().setHutStatus(status);
      if (!status.running || !status.url) {
        throw new Error(status.error ?? "Local Hut failed to start cleanly.");
      }
      const code = await onMintLocalPairCode();
      const tempClient = new EmberhutApiClient({ baseUrl: status.url });
      const reply = await tempClient.pair({ code, name: "Emberhut Desktop" });
      if (!reply.ok || !reply.access) {
        throw new Error("Local Hut refused pairing code.");
      }
      const session: SessionTokens = {
        serverUrl: status.url,
        accessToken: reply.access,
        ...(reply.refresh ? { refreshToken: reply.refresh } : {}),
        ...(reply.device ? { deviceId: reply.device } : {}),
      };
      await onSaveSession(session);
      await store.getState().connect({
        primaryUrl: status.url,
        accessToken: reply.access,
        session,
        onThemePage: onSyncServerTheme,
      });
      setHutPaired(true);
      setStep(2);
      pushToast({ title: "Local Hut initialized and paired", tone: "success" });
    } catch (err) {
      if (connectionMode === "preview") {
        setHutPaired(true);
        setStep(2);
        pushToast({ title: "Continuing in local preview workspace", tone: "info" });
      } else {
        pushToast({
          title: "Could not start local Hut",
          description: err instanceof Error ? err.message : "Check Hut logs in Settings",
          tone: "danger",
        });
      }
    } finally {
      setConnectingHut(false);
    }
  };

  const handlePairRemote = async () => {
    const cleanUrl = remoteUrl.trim().replace(/\/+$/, "");
    const cleanCode = pairCodeInput.trim();
    if (!cleanUrl || !cleanCode) return;
    setConnectingHut(true);
    try {
      const tempClient = new EmberhutApiClient({ baseUrl: cleanUrl });
      const reply = await tempClient.pair({ code: cleanCode, name: "Emberhut Desktop" });
      if (!reply.ok || !reply.access) {
        throw new Error("Server rejected the pairing code.");
      }
      const session: SessionTokens = {
        serverUrl: cleanUrl,
        accessToken: reply.access,
        ...(reply.refresh ? { refreshToken: reply.refresh } : {}),
        ...(reply.device ? { deviceId: reply.device } : {}),
      };
      await onSaveSession(session);
      await store.getState().connect({
        primaryUrl: cleanUrl,
        accessToken: reply.access,
        session,
        onThemePage: onSyncServerTheme,
      });
      setHutPaired(true);
      setStep(2);
      pushToast({ title: "Connected to server", tone: "success" });
    } catch (err) {
      pushToast({
        title: "Pairing failed",
        description: err instanceof Error ? err.message : "Check server URL and pairing code",
        tone: "danger",
      });
    } finally {
      setConnectingHut(false);
    }
  };

  const handleSaveClaudeSubscription = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setModelVerified(true);
      setStep(3);
      pushToast({ title: "Claude Subscription configured", tone: "success" });
      return;
    }
    setTestingModel(true);
    try {
      const payload = buildProviderRequest({
        provider: "claude",
        binaryPath: claudeBinaryPath,
        configDir: claudeConfigDir,
      });
      await client.saveAgentProvider(payload);
      setModelVerified(true);
      setStep(3);
      pushToast({ title: "Claude Subscription connected", tone: "success" });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "Could not save Claude Subscription", tone: "danger" });
    } finally {
      setTestingModel(false);
    }
  };

  const handleTestProvider = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setModelVerified(true);
      pushToast({ title: "Preview provider verified", tone: "success" });
      return;
    }
    setTestingModel(true);
    try {
      const payload = buildProviderRequest({
        provider,
        apiKey,
        baseUrl,
      });
      const testRes = await client.testAgentProvider(payload);
      if (!testRes.checked) {
        throw new Error("Provider connection check did not succeed.");
      }
      setModelVerified(true);
      const firstModel = testRes.models[0]?.id;
      pushToast({
        title: firstModel ? `Connected (${firstModel})` : "Provider connection verified",
        tone: "success",
      });
    } catch (err) {
      setModelVerified(false);
      pushToast({ title: "Provider test failed", description: err instanceof Error ? err.message : "Check credentials", tone: "danger" });
    } finally {
      setTestingModel(false);
    }
  };

  const handleTestAndSaveProvider = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setModelVerified(true);
      setStep(3);
      return;
    }
    setTestingModel(true);
    try {
      const payload = buildProviderRequest({
        provider,
        apiKey,
        baseUrl,
      });
      const testRes = await client.testAgentProvider(payload);
      if (!testRes.checked) {
        throw new Error("Provider test failed before saving.");
      }
      await client.saveAgentProvider(payload);
      setModelVerified(true);
      setStep(3);
      pushToast({ title: "Model provider verified & saved", tone: "success" });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "Could not save provider", tone: "danger" });
    } finally {
      setTestingModel(false);
    }
  };

  const persistPersonalization = async () => {
    const client = store.getState().getClient();
    if (client && connectionMode !== "preview") {
      if (emberName.trim()) {
        await client.renameEmber(emberName.trim()).catch(() => undefined);
      }
      await store
        .getState()
        .syncThemeToServer({ preset: choice.preset, appearance: choice.appearance })
        .catch(() => undefined);
    }
  };

  const handleFinish = async () => {
    await persistPersonalization();
    store.getState().navigate({ kind: "room", roomId: 1 });
  };

  const handleOpenConnections = async () => {
    await persistPersonalization();
    store.getState().navigate({ kind: "settings", pane: "connections" });
  };

  return (
    <div data-testid="onboarding-flow" className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--eh-bg)] px-6 py-8">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-6">
        {/* Top Hero */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <LivingEmberMark size={34} state="working" />
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--eh-text)]">Welcome to Emberhut</h1>
              <p className="text-[13px] text-[var(--eh-text-muted)]">
                Private assistant workspace on your hardware, with optional cloud account sync.
              </p>
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => store.getState().navigate({ kind: "room", roomId: 1 })}>
            Skip to workspace
          </Button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {STEPS.map((s) => {
            const active = s.id === step;
            const done = s.id < step || (s.id === 0 && accountSignedIn);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={cn(
                  "flex flex-col gap-0.5 rounded-[var(--eh-radius-md)] border px-3 py-2 text-left transition-colors",
                  active
                    ? "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)]"
                    : done
                      ? "border-[var(--eh-success)]/40 bg-[var(--eh-surface)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] opacity-75",
                )}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--eh-text-faint)]">
                  <span>{s.badge}</span>
                  {done && <Icon name="check" className="h-3 w-3 text-[var(--eh-success)]" />}
                </div>
                <div className="text-[13px] font-semibold text-[var(--eh-text)]">{s.title}</div>
                <div className="truncate text-[11px] text-[var(--eh-text-muted)]">{s.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Step 0: Optional Account */}
        {step === 0 && (
          <div data-testid="onboarding-step-account" className="flex flex-col gap-3">
            <AccountSignInPanel variant="onboarding" onAuthChange={setAccountAuth} onSkip={() => setStep(1)} />
            {accountSignedIn && (
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  data-testid="onboarding-continue-from-account"
                  iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
                  onClick={() => setStep(1)}
                >
                  Continue to Hut setup
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Step 1: Hut */}
        {step === 1 && (
          <Card data-testid="onboarding-step-1">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                  <Icon name="server" className="h-4 w-4 text-[var(--eh-accent)]" />
                  <span>Choose this computer&apos;s role</span>
                </div>
                <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                  Emberhut uses one <strong>Central Hut</strong> (your always-on server and brain). Your phone, companion desktops, and
                  optional <strong>Runner/Worker</strong> machines connect to it.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Where should your Hut live?">
                <button
                  type="button"
                  role="radio"
                  aria-checked={hutChoice === "local"}
                  data-testid="onboarding-hut-choice-local"
                  onClick={() => setHutChoice("local")}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    hutChoice === "local"
                      ? "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">This computer is your Central Hut</span>
                    <Badge tone="accent">Recommended</Badge>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--eh-accent)]">Recommended for first install</span>
                  <span className="text-[12px] leading-relaxed text-[var(--eh-text-muted)]">
                    Starts your central server and brain here — rooms, memory, tasks, and local agent sessions run on this machine.
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={hutChoice === "remote"}
                  data-testid="onboarding-hut-choice-remote"
                  onClick={() => setHutChoice("remote")}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    hutChoice === "remote"
                      ? "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">Connect to an existing Hut</span>
                    <Icon name="server" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
                  </div>
                  <span className="text-[11px] font-medium text-[var(--eh-text-faint)]">Remote Client</span>
                  <span className="text-[12px] leading-relaxed text-[var(--eh-text-muted)]">
                    Already run Emberhut on another PC, Mac, or server? Use this app as a client (and optionally pair as a Runner/Worker).
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={hutChoice === "cloud"}
                  data-testid="onboarding-hut-choice-cloud"
                  onClick={() => setHutChoice("cloud")}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    hutChoice === "cloud"
                      ? "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">Hosted Cloud</span>
                    <Badge tone="neutral">Coming soon</Badge>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--eh-text-faint)]">Waitlist</span>
                  <span className="text-[12px] leading-relaxed text-[var(--eh-text-muted)]">
                    Always-on managed cloud Huts are coming soon — join the waitlist or pick a linked Hut on your account.
                  </span>
                </button>
              </div>

              {hutChoice === "local" && (
                <div className="flex flex-col gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                    <Icon name="laptop" className="h-4 w-4 text-[var(--eh-accent)]" />
                    <span>Central Hut on this computer</span>
                    <Badge tone={hutStatus?.running ? "success" : "neutral"}>{hutStatus?.running ? "Running" : "Managed locally"}</Badge>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-[var(--eh-text-muted)]">
                    Installing here starts your central server and brain on loopback and pairs automatically with your OS keychain.
                  </p>
                  <ul className="flex flex-col gap-1.5 text-[12px] text-[var(--eh-text-muted)]">
                    <li className="flex items-start gap-2">
                      <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-success)]" />
                      <span>Rooms, memory, tasks, and local agent sessions run right on this computer.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-success)]" />
                      <span>Your phone and other laptops connect to this machine as Remote Clients (Step 3).</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-success)]" />
                      <span>Pair extra Macs, Linux boxes, or workstations anytime as Runner/Worker machines in Settings.</span>
                    </li>
                  </ul>
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant="primary"
                      loading={connectingHut}
                      iconLeft={<Icon name="play" className="h-4 w-4" />}
                      onClick={() => {
                        handleStartLocalHut().catch(() => undefined);
                      }}
                    >
                      Start &amp; pair Central Hut
                    </Button>
                    {hutPaired && <Badge tone="success">Connected</Badge>}
                  </div>
                </div>
              )}

              {hutChoice === "remote" && (
                <div className="flex flex-col gap-3">
                  <div
                    data-testid="onboarding-remote-explainer"
                    className="flex flex-col gap-1.5 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3.5"
                  >
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--eh-text)]">
                      <Icon name="laptop" className="h-4 w-4 text-[var(--eh-info)]" />
                      <span>Remote Client mode</span>
                      <Badge tone="info">Client only</Badge>
                    </div>
                    <p className="text-[12px] leading-relaxed text-[var(--eh-text-muted)]">
                      Your rooms, memory, and tasks stay on the Central Hut running on your other PC, Mac, or server. If you also want
                      coding sessions to run locally on this machine, pair it as a <strong>Runner/Worker</strong> afterward in{" "}
                      <strong>Settings › Devices, Hut &amp; Runners</strong>.
                    </p>
                  </div>
                  <Input
                    label="Central Hut URL"
                    monospace
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://hut.example.com"
                  />
                  <Input
                    label="Pairing code"
                    monospace
                    value={pairCodeInput}
                    onChange={(e) => setPairCodeInput(e.target.value)}
                    placeholder="e.g. PAIR-1234"
                  />
                  <div>
                    <Button
                      variant="primary"
                      loading={connectingHut}
                      disabled={!remoteUrl.trim() || !pairCodeInput.trim()}
                      iconLeft={<Icon name="server" className="h-4 w-4" />}
                      onClick={() => {
                        handlePairRemote().catch(() => undefined);
                      }}
                    >
                      Connect as Remote Client
                    </Button>
                  </div>
                </div>
              )}

              {hutChoice === "cloud" &&
                (!accountSignedIn ? (
                  <div
                    data-testid="onboarding-cloud-signin-prompt"
                    className="flex flex-col gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                        <Icon name="user-check" className="h-4 w-4 text-[var(--eh-accent)]" />
                        <span>Hosted Cloud (Waitlist)</span>
                      </div>
                      <Badge tone="neutral">Coming soon</Badge>
                    </div>
                    <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                      Managed cloud Huts are coming soon and link to your Emberhut cloud account so you can reach them from any device. Sign
                      in to join the waitlist, or switch back to make this computer your Central Hut with no account needed.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="primary" data-testid="onboarding-jump-to-account" onClick={() => setStep(0)}>
                        Sign in to Emberhut
                      </Button>
                      <Button variant="secondary" onClick={() => setHutChoice("local")}>
                        Make this computer my Central Hut
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="text-[14px] font-semibold text-[var(--eh-text)]">Hosted Cloud (Waitlist)</div>
                        <Badge tone="neutral">Coming soon</Badge>
                      </div>
                      <Badge tone="success" dot>
                        {accountAuth?.activeAccount?.email ?? accountAuth?.activeAccount?.accountId}
                      </Badge>
                    </div>
                    {accountAuth?.machines && accountAuth.machines.length > 0 && (
                      <div className="flex flex-col gap-1.5 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--eh-text-faint)]">
                          Linked Huts on your account
                        </div>
                        {accountAuth.machines.map((machine) => (
                          <div key={machine.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                            <span className="truncate font-medium text-[var(--eh-text)]">{machine.name}</span>
                            <Button
                              size="sm"
                              variant="subtle"
                              onClick={() => {
                                setRemoteUrl(relayConnectHint(machine));
                                setHutChoice("remote");
                              }}
                            >
                              Use hut
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                      Always-on dedicated cloud Hut containers are coming soon and rolling out progressively. Join the waitlist or connect
                      an existing linked Hut today.
                    </p>
                    <div>
                      <Button
                        variant={cloudWaitlistJoined ? "secondary" : "primary"}
                        disabled={cloudWaitlistJoined}
                        onClick={() => {
                          const client = store.getState().getClient();
                          if (!client || connectionMode === "preview") {
                            setCloudWaitlistJoined(true);
                            pushToast({ title: "Joined hosted Hut waitlist", tone: "success" });
                            return;
                          }
                          client
                            .joinWaitlist("cloud")
                            .then(() => {
                              setCloudWaitlistJoined(true);
                              pushToast({ title: "Joined hosted Hut waitlist", tone: "success" });
                            })
                            .catch((err) => {
                              pushToast({
                                title: "Could not join waitlist",
                                description: err instanceof Error ? err.message : "Request failed",
                                tone: "danger",
                              });
                            });
                        }}
                      >
                        {cloudWaitlistJoined ? "On waitlist" : "Join hosted Hut waitlist"}
                      </Button>
                    </div>
                  </div>
                ))}
            </CardBody>
          </Card>
        )}

        {/* Step 2: Model */}
        {step === 2 && (
          <Card data-testid="onboarding-step-2">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                  <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" />
                  <span>Connect Your AI Model</span>
                </div>
                {(modelVerified || (authChoice === "subscription" && claudeStatus?.state === "ready")) && (
                  <Badge tone="success">Verified</Badge>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Model connection method">
                <button
                  type="button"
                  role="radio"
                  aria-checked={authChoice === "subscription"}
                  data-testid="onboarding-choice-subscription"
                  onClick={() => setAuthChoice("subscription")}
                  className={cn(
                    "flex flex-col gap-1 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    authChoice === "subscription"
                      ? "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">Claude Subscription</span>
                    <Badge tone="accent">Recommended</Badge>
                  </div>
                  <span className="text-[12px] text-[var(--eh-text-muted)]">
                    Use your Claude Pro or Max plan via Claude Code — no API key needed.
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={authChoice === "api_key"}
                  data-testid="onboarding-choice-api-key"
                  onClick={() => setAuthChoice("api_key")}
                  className={cn(
                    "flex flex-col gap-1 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    authChoice === "api_key"
                      ? "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">API Key / Other Provider</span>
                    <Icon name="key" className="h-3.5 w-3.5 text-[var(--eh-text-faint)]" />
                  </div>
                  <span className="text-[12px] text-[var(--eh-text-muted)]">Anthropic, OpenAI, OpenRouter, DeepSeek, or local Ollama.</span>
                </button>
              </div>

              {authChoice === "subscription" ? (
                <>
                  <ClaudeSubscriptionCard
                    client={store.getState().getClient()}
                    endpointUrl={activeEndpointUrl}
                    isPreview={connectionMode === "preview"}
                    binaryPath={claudeBinaryPath}
                    configDir={claudeConfigDir}
                    onBinaryPathChange={setClaudeBinaryPath}
                    onConfigDirChange={setClaudeConfigDir}
                    onStatusChange={setClaudeStatus}
                    primaryActionLabel="Continue with Claude Subscription"
                    primaryActionLoading={testingModel}
                    onPrimaryAction={() => {
                      handleSaveClaudeSubscription().catch(() => undefined);
                    }}
                    onSwitchToApiKey={() => setAuthChoice("api_key")}
                  />

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Button variant="ghost" onClick={() => setStep(3)}>
                      Configure later
                    </Button>
                    {claudeStatus?.state !== "ready" && (
                      <Button
                        variant="secondary"
                        loading={testingModel}
                        onClick={() => {
                          handleSaveClaudeSubscription().catch(() => undefined);
                        }}
                      >
                        Save Claude Subscription
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <Select
                    label="Provider"
                    value={provider}
                    onChange={(nextProvider) => {
                      setProvider(nextProvider);
                      const nextMeta = getProviderMeta(nextProvider);
                      setBaseUrl(nextMeta.takesBaseUrl !== "no" ? nextMeta.defaultUrl : "");
                    }}
                    options={API_PROVIDER_CATALOG.map((p) => ({ value: p.id, label: p.label }))}
                  />

                  {getProviderMeta(provider).takesKey !== "no" && (
                    <Input
                      label={getProviderMeta(provider).takesKey === "optional" ? "API Key (optional)" : "API Key"}
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste provider API key"
                    />
                  )}

                  {getProviderMeta(provider).takesBaseUrl !== "no" && (
                    <Input
                      label={getProviderMeta(provider).takesBaseUrl === "required" ? "Base URL" : "Base URL (optional)"}
                      monospace
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder={getProviderMeta(provider).defaultUrl || "https://api.example.com/v1"}
                    />
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Button variant="ghost" onClick={() => setStep(3)}>
                      Configure later
                    </Button>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        loading={testingModel}
                        onClick={() => {
                          handleTestProvider().catch(() => undefined);
                        }}
                      >
                        Test connection
                      </Button>
                      <Button
                        variant="primary"
                        loading={testingModel}
                        iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
                        onClick={() => {
                          handleTestAndSaveProvider().catch(() => undefined);
                        }}
                      >
                        Save &amp; continue
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardBody>
          </Card>
        )}

        {/* Step 3: Reachability & Mobile QR */}
        {step === 3 && (
          <Card data-testid="onboarding-step-3">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                <Icon name="smartphone" className="h-4 w-4 text-[var(--eh-accent)]" />
                <span>Reach Your Hut Anywhere</span>
              </div>
              <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                Scan from the Emberhut mobile app or copy this one-time code to add a second device over encrypted peer pairing.
              </p>

              <div className="flex flex-wrap items-center gap-4 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                <QrMatrixSvg
                  value={mobilePairCode ? `emberhut://connect?code=${mobilePairCode}` : activeEndpointUrl}
                  sizePx={124}
                  label="Onboarding pairing QR"
                />
                <div className="flex flex-col gap-2">
                  <div className="font-mono text-[18px] font-bold tracking-widest text-[var(--eh-text)]">{mobilePairCode || "—"}</div>
                  <div className="text-[12px] text-[var(--eh-text-muted)]">Endpoint: {activeEndpointUrl}</div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      refreshPairingCode().catch(() => undefined);
                    }}
                  >
                    {mobilePairCode ? "Refresh code" : "Generate code"}
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <Button variant="ghost" iconLeft={<Icon name="arrow-left" className="h-4 w-4" />} onClick={() => setStep(2)}>
                  Back
                </Button>
                <Button variant="primary" iconRight={<Icon name="arrow-right" className="h-4 w-4" />} onClick={() => setStep(4)}>
                  Continue
                </Button>
              </div>
            </CardBody>
          </Card>
        )}

        {/* Step 4: Ready */}
        {step === 4 && (
          <Card data-testid="onboarding-step-4">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" />
                <span>Personalize &amp; Say Hello</span>
              </div>

              <Input label="Assistant name" value={emberName} onChange={(e) => setEmberName(e.target.value)} placeholder="Ember" />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--eh-text)]">
                  <Icon name="palette" className="h-4 w-4 text-[var(--eh-text-muted)]" />
                  <span>Theme &amp; Preset</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(presets.some((p) => p.group === "modern") ? presets.filter((p) => p.group === "modern") : presets.slice(0, 6)).map(
                    (p) => (
                      <Button
                        key={p.id}
                        size="sm"
                        variant={choice.preset === p.id ? "primary" : "secondary"}
                        onClick={() => {
                          setPreset(p.id);
                          store
                            .getState()
                            .syncThemeToServer({ preset: p.id })
                            .catch(() => undefined);
                        }}
                      >
                        {p.name}
                      </Button>
                    ),
                  )}
                  <SegmentedControl
                    aria-label="Onboarding appearance"
                    value={choice.appearance}
                    onChange={(nextApp) => {
                      setAppearance(nextApp);
                      store
                        .getState()
                        .syncThemeToServer({ appearance: nextApp })
                        .catch(() => undefined);
                    }}
                    options={[
                      { value: "dark", label: "Dark" },
                      { value: "light", label: "Light" },
                      { value: "system", label: "System" },
                    ]}
                  />
                </div>
              </div>

              <div
                data-testid="onboarding-step-4-connections"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--eh-text)]">
                    <Icon name="plug-zap" className="h-4 w-4 text-[var(--eh-accent)]" />
                    <span>Connect your tools &amp; accounts</span>
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--eh-text-muted)]">
                    Link Gmail, Slack, WhatsApp, Chrome Extension, Mac Helper (Hands), Runner machines, and MCP plugins in the Plugins &amp;
                    Connections hub.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="onboarding-setup-connections"
                  iconRight={<Icon name="arrow-right" className="h-3.5 w-3.5" />}
                  onClick={() => {
                    handleOpenConnections().catch(() => undefined);
                  }}
                >
                  Set up Connections
                </Button>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--eh-border-subtle)] pt-3">
                <Button variant="ghost" iconLeft={<Icon name="arrow-left" className="h-4 w-4" />} onClick={() => setStep(3)}>
                  Back
                </Button>
                <Button
                  variant="primary"
                  iconLeft={<Icon name="check" className="h-4 w-4" />}
                  onClick={() => {
                    handleFinish().catch(() => undefined);
                  }}
                >
                  Say hello
                </Button>
              </div>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}

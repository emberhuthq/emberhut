import { useCallback, useEffect, useRef, useState } from "react";
import { cloudAccountApi } from "@/api/account.ts";
import { OpenSecondApiClient } from "@/api/client.ts";
import type { ClaudeCliStatus } from "@/api/types.ts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  Icon,
  Input,
  ProgressBar,
  QUIET_THEME_OPTIONS,
  SegmentedControl,
  Select,
  cn,
  useTheme,
  useToast,
} from "@/design-system/index.ts";
import { AccountSignInPanel } from "@/features/account/AccountSignInPanel.tsx";
import { HomeSetupStep } from "@/features/account/accountComputers.tsx";
import { ClaudeSubscriptionCard } from "@/features/onboarding/ClaudeSubscriptionCard.tsx";
import {
  EmberLiteClient,
  EmberLiteError,
  buildEmberLiteProviderRequest,
  summarizeEmberLiteQuota,
  type EmberLiteQuota,
} from "@/features/onboarding/emberLiteClient.ts";
import {
  ONBOARDING_API_PROVIDERS,
  buildOnboardingProviderRequest,
  buildProviderRequest,
  getOnboardingApiProviderMeta,
  type OnboardingApiProviderId,
} from "@/features/onboarding/providerCatalog.ts";
import { QrMatrixSvg } from "@/features/settings/QrMatrixSvg.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { AccountAuthState, HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { EmberMark } from "@/ui/EmberMark.tsx";

export interface OnboardingFlowProps {
  onStartHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: SessionTokens) => Promise<void>;
  onSyncServerTheme: (page: import("@/design-system/theme/types.ts").ThemePage) => void;
}

type OnboardingStep = "ai" | "account" | "ready";
type AiSetupChoice = "lite" | "subscription" | "api_key";
type LocalSetupState = "starting" | "ready" | "error";

const STEPS: readonly { id: OnboardingStep; badge: string; title: string; subtitle: string }[] = [
  { id: "ai", badge: "Step 1", title: "Choose AI", subtitle: "Ember Lite or your own" },
  { id: "account", badge: "Optional", title: "Account", subtitle: "Ember Lite & sync" },
  { id: "ready", badge: "Optional", title: "Personalize", subtitle: "Name, theme & phone" },
];

/** Zero-ceremony first-run onboarding: silent local server auto-start, Ember Lite or BYO AI, optional account & personalization. */
export function OnboardingFlow({ onStartHut, onMintLocalPairCode, onSaveSession, onSyncServerTheme }: OnboardingFlowProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const { choice, quietTheme, setPreset, setAppearance } = useTheme();
  const hutStatus = useWorkspace((s) => s.hutStatus);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const activeUrl = useWorkspace((s) => s.activeUrl);

  const [step, setStep] = useState<OnboardingStep>("ai");
  const isConnected = connectionMode === "live" || Boolean(activeUrl);
  const [localSetup, setLocalSetup] = useState<LocalSetupState>(() =>
    isConnected ? "ready" : hutStatus?.available ? "starting" : "ready",
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const autoStartedRef = useRef(false);

  const [accountAuth, setAccountAuth] = useState<AccountAuthState | null>(null);
  const [liteUrl, setLiteUrl] = useState<string | null>(null);
  const [liteQuota, setLiteQuota] = useState<EmberLiteQuota | null>(null);
  const [liteQuotaLoading, setLiteQuotaLoading] = useState(false);
  const [liteQuotaError, setLiteQuotaError] = useState<string | null>(null);
  const [startingLite, setStartingLite] = useState(false);

  const [authChoice, setAuthChoice] = useState<AiSetupChoice>("lite");
  const [apiProvider, setApiProvider] = useState<OnboardingApiProviderId>("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiModel, setApiModel] = useState("");
  const [claudeBinaryPath, setClaudeBinaryPath] = useState("");
  const [claudeConfigDir, setClaudeConfigDir] = useState("");
  const [claudeStatus, setClaudeStatus] = useState<ClaudeCliStatus | null>(null);
  const [testingModel, setTestingModel] = useState(false);
  const [modelVerified, setModelVerified] = useState(false);

  const [remoteOpen, setRemoteOpen] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState("http://127.0.0.1:18990");
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [connectingRemote, setConnectingRemote] = useState(false);

  const [mobilePairCode, setMobilePairCode] = useState<string>(() => (connectionMode === "preview" ? "PAIR-2048" : ""));
  const [emberName, setEmberName] = useState("Ember");

  const activeEndpointUrl = activeUrl ?? hutStatus?.url ?? remoteUrl.trim();
  const accountSignedIn = Boolean(accountAuth?.phase === "signed_in" && accountAuth.activeAccount);
  const selectedApiMeta = getOnboardingApiProviderMeta(apiProvider);

  const startLocalAutomatically = useCallback(async () => {
    setLocalSetup("starting");
    setLocalError(null);
    try {
      const status = await onStartHut();
      store.getState().setHutStatus(status);
      if (!status.running || !status.url) {
        throw new Error(status.error ?? "Local server did not start cleanly.");
      }
      const code = await onMintLocalPairCode();
      const tempClient = new OpenSecondApiClient({ baseUrl: status.url });
      const reply = await tempClient.pair({ code, name: "OpenSecond Desktop" });
      if (!reply.ok || !reply.access) {
        throw new Error("Local server refused the pairing code.");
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
      setLocalSetup("ready");
    } catch (err) {
      setLocalSetup("error");
      setLocalError(err instanceof Error ? err.message : "Could not start on this computer.");
    }
  }, [onMintLocalPairCode, onSaveSession, onStartHut, onSyncServerTheme, store]);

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
    getDesktopBridge()
      .platform.getInfo()
      .then((info) => {
        if (!active) return;
        if (info.liteUrl) setLiteUrl(info.liteUrl);
        if (info.isElectron && !autoStartedRef.current && !isConnected) {
          autoStartedRef.current = true;
          startLocalAutomatically().catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unsub();
    };
  }, [isConnected, startLocalAutomatically]);

  useEffect(() => {
    if (isConnected) {
      setLocalSetup("ready");
      autoStartedRef.current = true;
      return;
    }
    if (autoStartedRef.current) return;
    if (hutStatus?.available) {
      autoStartedRef.current = true;
      startLocalAutomatically().catch(() => undefined);
    }
  }, [hutStatus?.available, isConnected, startLocalAutomatically]);

  // Check Ember Lite allowance whenever the user is signed in and viewing the Ember Lite card.
  useEffect(() => {
    if (!accountSignedIn) {
      setLiteQuota(null);
      setLiteQuotaError(null);
      setLiteQuotaLoading(false);
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge.account.getAccessToken) return;

    const ctrl = new AbortController();
    setLiteQuotaLoading(true);
    setLiteQuotaError(null);

    const client = new EmberLiteClient({
      endpointUrl: liteUrl,
      getToken: () => bridge.account.getAccessToken?.() ?? Promise.resolve(null),
    });

    client
      .getQuota(ctrl.signal)
      .then((quota) => {
        if (!ctrl.signal.aborted) {
          setLiteQuota(quota);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        if (err instanceof EmberLiteError && err.isQuotaExhausted) {
          setLiteQuota({
            used: 1,
            limit: 1,
            remaining: 0,
            usedRatio: 1,
            resetsAt: null,
            tier: null,
            nearingLimit: true,
            exhausted: true,
          });
          return;
        }
        setLiteQuotaError(err instanceof Error ? err.message : "Could not check free allowance.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setLiteQuotaLoading(false);
        }
      });

    return () => ctrl.abort();
  }, [accountSignedIn, liteUrl]);

  const refreshPairingCode = useCallback(async () => {
    const client = store.getState().getClient();
    if (client && connectionMode !== "preview") {
      try {
        const res = await client.mintPairingCode();
        setMobilePairCode(res.code);
        return;
      } catch (err) {
        pushToast({ title: err instanceof Error ? err.message : "Could not generate pairing code", tone: "danger" });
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
        pushToast({ title: err instanceof Error ? err.message : "Could not generate pairing code", tone: "danger" });
      }
    }
  }, [connectionMode, onMintLocalPairCode, pushToast, store]);

  useEffect(() => {
    if (step !== "ready" || mobilePairCode || connectionMode === "preview") return;
    refreshPairingCode().catch(() => undefined);
  }, [step, mobilePairCode, connectionMode, refreshPairingCode]);

  const handleStartWithEmberLite = async () => {
    setStartingLite(true);
    try {
      const client = store.getState().getClient();
      if (client && connectionMode !== "preview") {
        const bearerToken =
          (await getDesktopBridge()
            .account.getAccessToken?.()
            .catch(() => null)) ?? null;
        await client.saveAgentProvider(
          buildEmberLiteProviderRequest({
            endpointUrl: liteUrl,
            bearerToken,
          }),
        );
      }
      setModelVerified(true);
      pushToast({ title: "Ember Lite ready", tone: "success" });
      store.getState().navigate({ kind: "room", roomId: 1 });
    } catch (err) {
      pushToast({
        title: "Could not enable Ember Lite",
        description: err instanceof Error ? err.message : "Try again or choose another AI option.",
        tone: "danger",
      });
    } finally {
      setStartingLite(false);
    }
  };

  const handleSaveClaudeSubscription = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setModelVerified(true);
      pushToast({ title: "Claude Subscription connected", tone: "success" });
      store.getState().navigate({ kind: "room", roomId: 1 });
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
      pushToast({ title: "Claude Subscription connected", tone: "success" });
      store.getState().navigate({ kind: "room", roomId: 1 });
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
      const payload = buildOnboardingProviderRequest({
        provider: apiProvider,
        apiKey,
        baseUrl,
        model: apiModel,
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
      store.getState().navigate({ kind: "room", roomId: 1 });
      return;
    }
    setTestingModel(true);
    try {
      const payload = buildOnboardingProviderRequest({
        provider: apiProvider,
        apiKey,
        baseUrl,
        model: apiModel,
      });
      const testRes = await client.testAgentProvider(payload);
      if (!testRes.checked) {
        throw new Error("Provider test failed before saving.");
      }
      await client.saveAgentProvider(payload);
      setModelVerified(true);
      pushToast({ title: "AI provider verified & saved", tone: "success" });
      store.getState().navigate({ kind: "room", roomId: 1 });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "Could not save provider", tone: "danger" });
    } finally {
      setTestingModel(false);
    }
  };

  const handlePairRemote = async () => {
    const cleanUrl = remoteUrl.trim().replace(/\/+$/, "");
    const cleanCode = pairCodeInput.trim();
    if (!cleanUrl || !cleanCode) return;
    setConnectingRemote(true);
    try {
      const tempClient = new OpenSecondApiClient({ baseUrl: cleanUrl });
      const reply = await tempClient.pair({ code: cleanCode, name: "OpenSecond Desktop" });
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
      setLocalSetup("ready");
      setLocalError(null);
      setRemoteOpen(false);
      pushToast({ title: "Connected to your Home device", tone: "success" });
    } catch (err) {
      pushToast({
        title: "Connection failed",
        description: err instanceof Error ? err.message : "Check server address and pairing code",
        tone: "danger",
      });
    } finally {
      setConnectingRemote(false);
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

  const quotaSummary = liteQuota ? summarizeEmberLiteQuota(liteQuota) : null;
  const quotaPct = liteQuota && liteQuota.limit > 0 ? Math.min(100, (liteQuota.used / liteQuota.limit) * 100) : 0;

  return (
    <div data-testid="onboarding-flow" className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--eh-bg)] px-6 py-8">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-6">
        {/* Top Hero */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <EmberMark variant="compact" size={36} state={localSetup === "starting" ? "working" : "idle"} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-section-title font-bold tracking-[-0.02em] text-[var(--eh-text)]">Welcome to OpenSecond</h1>
                <Badge
                  data-testid="onboarding-local-status"
                  tone={localSetup === "ready" ? "success" : localSetup === "error" ? "warn" : "info"}
                  dot
                >
                  {localSetup === "ready"
                    ? "Ready on this computer"
                    : localSetup === "error"
                      ? "Local setup paused"
                      : "Starting on this computer…"}
                </Badge>
              </div>
              <p className="text-list text-[var(--eh-text-muted)]">
                Private assistant workspace on this computer — pick how you want to think and start chatting right away.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {localSetup === "error" && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  startLocalAutomatically().catch(() => undefined);
                }}
              >
                Retry local setup
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => store.getState().navigate({ kind: "room", roomId: 1 })}>
              Skip to workspace
            </Button>
          </div>
        </div>

        {localSetup === "error" && localError && (
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-warn)]/40 bg-[var(--eh-warn-soft)] px-3.5 py-2.5 text-caption text-[var(--eh-warn-text)]">
            {localError} You can retry local setup above or connect to an existing server below.
          </div>
        )}

        {/* Streamlined 3-step Bar */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {STEPS.map((s) => {
            const active = s.id === step;
            const done = (s.id === "ai" && modelVerified) || (s.id === "account" && accountSignedIn);
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`onboarding-nav-${s.id}`}
                onClick={() => setStep(s.id)}
                className={cn(
                  "flex flex-col gap-0.5 rounded-[var(--eh-radius-md)] border px-3 py-2 text-left transition-colors",
                  active
                    ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
                    : done
                      ? "border-[var(--eh-success)]/40 bg-[var(--eh-surface)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] opacity-80 hover:opacity-100",
                )}
              >
                <div className="flex items-center justify-between text-micro font-semibold uppercase tracking-wide text-[var(--eh-text-faint)]">
                  <span>{s.badge}</span>
                  {done && <Icon name="check" className="h-3 w-3 text-[var(--eh-success)]" />}
                </div>
                <div className="text-list font-semibold text-[var(--eh-text)]">{s.title}</div>
                <div className="truncate text-micro text-[var(--eh-text-muted)]">{s.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Step 1: Choose AI */}
        {step === "ai" && (
          <Card data-testid="onboarding-step-ai">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-body font-semibold text-[var(--eh-text)]">
                  <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" />
                  <span>Choose Your AI</span>
                </div>
                {(modelVerified || (authChoice === "subscription" && claudeStatus?.state === "ready")) && (
                  <Badge tone="success">Ready</Badge>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="AI setup choice">
                <button
                  type="button"
                  role="radio"
                  aria-checked={authChoice === "lite"}
                  data-testid="onboarding-choice-lite"
                  onClick={() => setAuthChoice("lite")}
                  className={cn(
                    "flex flex-col gap-1 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    authChoice === "lite"
                      ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-list font-semibold text-[var(--eh-text)]">Start with Ember Lite (free)</span>
                    <Badge tone="accent">Fastest</Badge>
                  </div>
                  <span className="text-caption text-[var(--eh-text-muted)]">Reach chat in under 30 seconds — zero API keys needed.</span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={authChoice === "subscription"}
                  data-testid="onboarding-choice-subscription"
                  onClick={() => setAuthChoice("subscription")}
                  className={cn(
                    "flex flex-col gap-1 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
                    authChoice === "subscription"
                      ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">Claude Subscription</span>
                    <Icon name="terminal" className="h-3.5 w-3.5 text-[var(--eh-text-faint)]" />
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
                      ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--eh-text)]">Bring your own AI</span>
                    <Icon name="key" className="h-3.5 w-3.5 text-[var(--eh-text-faint)]" />
                  </div>
                  <span className="text-[12px] text-[var(--eh-text-muted)]">
                    Connect Claude, OpenAI, Gemini, Ollama, or any compatible endpoint.
                  </span>
                </button>
              </div>

              {authChoice === "lite" && (
                <div
                  data-testid="onboarding-lite-panel"
                  className="flex flex-col gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-body font-semibold text-[var(--eh-text)]">Ember Lite (free starter allowance)</div>
                      <p className="mt-0.5 text-caption text-[var(--eh-text-muted)]">
                        Start chatting immediately on this computer without managing keys or billing. Switch to your own AI anytime.
                      </p>
                    </div>
                    {accountSignedIn && (
                      <Badge tone="success" dot>
                        {accountAuth?.activeAccount?.email ?? accountAuth?.activeAccount?.accountId}
                      </Badge>
                    )}
                  </div>

                  {accountSignedIn ? (
                    <>
                      {liteQuotaLoading && (
                        <div className="flex items-center gap-2 text-caption text-[var(--eh-text-muted)]">
                          <Icon name="loader" className="h-4 w-4 animate-spin text-[var(--eh-accent)]" />
                          <span>Checking your Ember Lite allowance…</span>
                        </div>
                      )}

                      {liteQuota && quotaSummary && (
                        <div
                          data-testid="ember-lite-quota-card"
                          className="flex flex-col gap-2 rounded-[var(--eh-radius-sm)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
                            <span className="font-medium text-[var(--eh-text)]">{quotaSummary.headline}</span>
                            {liteQuota.tier && <Badge tone="neutral">{liteQuota.tier}</Badge>}
                          </div>
                          {liteQuota.limit > 0 && (
                            <ProgressBar
                              value={quotaPct}
                              tone={quotaSummary.tone === "danger" ? "danger" : quotaSummary.tone === "warn" ? "warn" : "accent"}
                              size="sm"
                            />
                          )}
                          {liteQuota.resetsAt && (
                            <div className="text-caption text-[var(--eh-text-faint)]">Resets {liteQuota.resetsAt}</div>
                          )}
                        </div>
                      )}

                      {liteQuotaError && (
                        <div className="text-caption text-[var(--eh-text-muted)]">
                          Could not preview quota right now ({liteQuotaError}). You can still start chatting or connect your own AI.
                        </div>
                      )}

                      {(liteQuota?.nearingLimit || liteQuota?.exhausted) && quotaSummary?.nudge && (
                        <div
                          data-testid="ember-lite-upgrade-nudge"
                          className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--eh-radius-sm)] border border-[var(--eh-warn)]/40 bg-[var(--eh-warn-soft)] px-3 py-2.5 text-caption text-[var(--eh-warn-text)]"
                        >
                          <span>{quotaSummary.nudge}</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button size="sm" variant="secondary" onClick={() => setAuthChoice("subscription")}>
                              Connect Claude
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => setAuthChoice("api_key")}>
                              Use API key / Ollama
                            </Button>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <Button size="sm" variant="ghost" onClick={() => setStep("ready")}>
                          Personalize first
                        </Button>
                        <Button
                          variant="primary"
                          data-testid="onboarding-start-lite-btn"
                          loading={startingLite}
                          iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
                          onClick={() => {
                            handleStartWithEmberLite().catch(() => undefined);
                          }}
                        >
                          Start with Ember Lite (free)
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div data-testid="ember-lite-signin-box" className="flex flex-col gap-3">
                      <p className="text-caption text-[var(--eh-text-muted)]">
                        {accountAuth?.configured
                          ? "Sign in once with your OpenSecond account to unlock your free Ember Lite allowance — no API key needed."
                          : "Start with Ember Lite right away, or sign in to sync your free allowance across devices."}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" variant="ghost" onClick={() => setAuthChoice("subscription")}>
                            Use Claude Subscription
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setAuthChoice("api_key")}>
                            Use API key / Ollama
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setStep("ready")}>
                            Personalize first
                          </Button>
                        </div>
                        {accountAuth?.configured ? (
                          <Button
                            variant="primary"
                            data-testid="onboarding-lite-signin-btn"
                            iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
                            onClick={() => setStep("account")}
                          >
                            Sign in to start with Ember Lite
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            data-testid="onboarding-start-lite-btn"
                            loading={startingLite}
                            iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
                            onClick={() => {
                              handleStartWithEmberLite().catch(() => undefined);
                            }}
                          >
                            Start with Ember Lite (free)
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {authChoice === "subscription" && (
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
                    <Button variant="ghost" onClick={() => setStep("ready")}>
                      Personalize &amp; configure later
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
              )}

              {authChoice === "api_key" && (
                <>
                  <Select
                    label="Provider"
                    value={apiProvider}
                    onChange={(nextProvider) => {
                      setApiProvider(nextProvider);
                      const nextMeta = getOnboardingApiProviderMeta(nextProvider);
                      setBaseUrl(nextMeta.takesBaseUrl !== "no" ? nextMeta.defaultUrl : "");
                      setApiModel(nextMeta.defaultModel);
                    }}
                    options={ONBOARDING_API_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
                  />

                  {selectedApiMeta.takesKey !== "no" && (
                    <Input
                      label={selectedApiMeta.takesKey === "optional" ? "API Key (optional)" : "API Key"}
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste provider API key"
                    />
                  )}

                  {selectedApiMeta.takesBaseUrl !== "no" && (
                    <Input
                      label={selectedApiMeta.takesBaseUrl === "required" ? "Base URL" : "Base URL (optional)"}
                      monospace
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder={selectedApiMeta.defaultUrl || "https://api.example.com/v1"}
                    />
                  )}

                  {(selectedApiMeta.defaultModel !== "" || selectedApiMeta.serverProvider === "openai-compatible") && (
                    <Input
                      label="Model (optional)"
                      monospace
                      value={apiModel}
                      onChange={(e) => setApiModel(e.target.value)}
                      placeholder={selectedApiMeta.defaultModel || "model-id"}
                    />
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Button variant="ghost" onClick={() => setStep("ready")}>
                      Personalize &amp; configure later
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
                        Save &amp; start chatting
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardBody>
          </Card>
        )}

        {/* Step 2 (Optional): OpenSecond Cloud Account */}
        {step === "account" && (
          <div data-testid="onboarding-step-account" className="flex flex-col gap-3">
            <AccountSignInPanel variant="onboarding" onAuthChange={setAccountAuth} onSkip={() => setStep("ai")} />
            {accountSignedIn && accountAuth && (
              <HomeSetupStep auth={accountAuth} serverUrl={activeUrl} getClient={() => store.getState().getClient()} />
            )}
            {accountSignedIn && (
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  data-testid="onboarding-continue-from-account"
                  iconRight={<Icon name="arrow-right" className="h-4 w-4" />}
                  onClick={() => setStep("ai")}
                >
                  Continue to AI setup
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Step 3 (Optional): Personalize, Phone QR & Connections */}
        {step === "ready" && (
          <Card data-testid="onboarding-step-ready">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center gap-2 text-body font-semibold text-[var(--eh-text)]">
                <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" />
                <span>Personalize &amp; Say Hello</span>
              </div>

              <Input label="Assistant name" value={emberName} onChange={(e) => setEmberName(e.target.value)} placeholder="Ember" />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-list font-medium text-[var(--eh-text)]">
                  <Icon name="palette" className="h-4 w-4 text-[var(--eh-text-muted)]" />
                  <span>Theme &amp; Preset</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {QUIET_THEME_OPTIONS.map((option) => (
                    <Button
                      key={option.id}
                      size="sm"
                      variant={quietTheme === option.id ? "primary" : "secondary"}
                      onClick={() => {
                        setPreset(option.preset);
                        setAppearance(option.appearance);
                        store
                          .getState()
                          .syncThemeToServer({ preset: option.preset, appearance: option.appearance })
                          .catch(() => undefined);
                      }}
                    >
                      {option.name}
                    </Button>
                  ))}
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

              <div className="flex flex-wrap items-center gap-4 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                <QrMatrixSvg
                  value={mobilePairCode ? `opensecond://connect?code=${mobilePairCode}` : activeEndpointUrl}
                  sizePx={108}
                  label="Phone pairing QR"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 text-list font-semibold text-[var(--eh-text)]">
                    <Icon name="smartphone" className="h-4 w-4 text-[var(--eh-accent)]" />
                    <span>Pair your phone with your Home device</span>
                  </div>
                  <p className="text-caption text-[var(--eh-text-muted)]">
                    Scan from the OpenSecond mobile app or enter this one-time code later in Settings › Devices.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    <span className="font-mono text-body font-semibold tracking-widest text-[var(--eh-text)]">{mobilePairCode || "—"}</span>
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
              </div>

              <div
                data-testid="onboarding-step-ready-connections"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-list font-semibold text-[var(--eh-text)]">
                    <Icon name="plug-zap" className="h-4 w-4 text-[var(--eh-accent)]" />
                    <span>Connect your tools &amp; accounts</span>
                  </div>
                  <p className="mt-0.5 text-caption text-[var(--eh-text-muted)]">
                    Link Gmail, Slack, WhatsApp, Chrome Extension, Mac Helper, worker machines, and MCP plugins anytime.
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
                <Button variant="ghost" iconLeft={<Icon name="arrow-left" className="h-4 w-4" />} onClick={() => setStep("ai")}>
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

        {/* Subtle Secondary Remote Server Disclosure */}
        <div className="flex flex-col gap-3">
          <button
            type="button"
            data-testid="onboarding-remote-disclosure-toggle"
            aria-expanded={remoteOpen}
            onClick={() => setRemoteOpen((open) => !open)}
            className="flex items-center justify-center gap-1.5 self-center rounded-[var(--eh-radius-sm)] px-2.5 py-1 text-caption font-medium text-[var(--eh-text-muted)] transition-colors hover:text-[var(--eh-text)]"
          >
            <Icon name={remoteOpen ? "chevron-down" : "chevron-right"} className="h-3.5 w-3.5" />
            <span>Connect to an existing or remote server</span>
          </button>

          {remoteOpen && (
            <Card data-testid="onboarding-remote-disclosure-panel">
              <CardBody className="flex flex-col gap-3 py-4">
                <p className="text-caption text-[var(--eh-text-muted)]">
                  Already run OpenSecond on your Home device? Pair this app directly with that server instead of running locally.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    label="Your Home device address"
                    monospace
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://home.example.com"
                  />
                  <Input
                    label="Pairing code"
                    monospace
                    value={pairCodeInput}
                    onChange={(e) => setPairCodeInput(e.target.value)}
                    placeholder="e.g. PAIR-1234"
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    variant="secondary"
                    loading={connectingRemote}
                    disabled={!remoteUrl.trim() || !pairCodeInput.trim()}
                    onClick={() => {
                      handlePairRemote().catch(() => undefined);
                    }}
                  >
                    Connect to server
                  </Button>
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

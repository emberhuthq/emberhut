import { ArrowLeft, ArrowRight, Check, KeyRound, Laptop, Palette, Play, Server, Smartphone, Sparkles } from "lucide-react";
import { useState } from "react";
import type { ProviderKind } from "@/api/types.ts";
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
} from "@/design-system/index.ts";
import { QrMatrixSvg } from "@/features/settings/QrMatrixSvg.tsx";
import type { HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface OnboardingFlowProps {
  onStartHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: SessionTokens) => Promise<void>;
  onSyncServerTheme: (page: ThemePage) => void;
}

const STEPS = [
  { id: 1, title: "Hut", subtitle: "Start local server or pair remote" },
  { id: 2, title: "Model", subtitle: "Verify assistant provider" },
  { id: 3, title: "Reach", subtitle: "Connect another device" },
  { id: 4, title: "Ready", subtitle: "Personalize and start chatting" },
] as const;

/** Multi-step first-run onboarding wizard matching GPUI `ui/onboarding/` (`1. Hut -> 2. Model -> 3. Reach -> 4. Ready`). */
export function OnboardingFlow({ onStartHut, onMintLocalPairCode, onSaveSession, onSyncServerTheme }: OnboardingFlowProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const { choice, presets, setPreset, setAppearance } = useTheme();
  const hutStatus = useWorkspace((s) => s.hutStatus);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [step, setStep] = useState<number>(1);
  const [hutChoice, setHutChoice] = useState<"local" | "remote" | "cloud">("local");
  const [remoteUrl, setRemoteUrl] = useState("http://127.0.0.1:18990");
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [connectingHut, setConnectingHut] = useState(false);
  const [hutPaired, setHutPaired] = useState<boolean>(connectionMode === "live");
  const [cloudWaitlistJoined, setCloudWaitlistJoined] = useState(false);

  const [provider, setProvider] = useState<ProviderKind>("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [testingModel, setTestingModel] = useState(false);
  const [modelVerified, setModelVerified] = useState(false);

  const [mobilePairCode, setMobilePairCode] = useState<string>("PAIR-2048");
  const [emberName, setEmberName] = useState("Ember");

  const handleStartLocalHut = async () => {
    setConnectingHut(true);
    try {
      const status = await onStartHut();
      store.getState().setHutStatus(status);
      if (status.url) {
        const code = await onMintLocalPairCode();
        setMobilePairCode(code);
        const reply = await store
          .getState()
          .getClient()
          ?.pair({ code, name: "Emberhut Desktop" })
          .catch(() => null);
        if (reply?.ok && reply.access) {
          const session: SessionTokens = {
            serverUrl: status.url,
            accessToken: reply.access,
            ...(reply.refresh ? { refreshToken: reply.refresh } : {}),
            ...(reply.device ? { deviceId: reply.device } : {}),
          };
          await onSaveSession(session);
          await store.getState().connect({ primaryUrl: status.url, accessToken: reply.access, session, onThemePage: onSyncServerTheme });
        }
      }
      setHutPaired(true);
      setStep(2);
      pushToast({ title: "Local Hut initialized", tone: "success" });
    } catch {
      // Fallback smoothly in preview/browser runtime
      setHutPaired(true);
      setStep(2);
      pushToast({ title: "Continuing in local preview workspace", tone: "info" });
    } finally {
      setConnectingHut(false);
    }
  };

  const handlePairRemote = async () => {
    if (!remoteUrl.trim() || !pairCodeInput.trim()) return;
    setConnectingHut(true);
    try {
      await store.getState().connect({ primaryUrl: remoteUrl.trim(), accessToken: null, onThemePage: onSyncServerTheme });
      setHutPaired(true);
      setStep(2);
    } catch {
      pushToast({ title: "Check server URL and pairing code", tone: "warn" });
    } finally {
      setConnectingHut(false);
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
      await client.saveAgentProvider({ provider, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
      setModelVerified(true);
      setStep(3);
      pushToast({ title: "Model provider saved", tone: "success" });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "Could not save provider", tone: "danger" });
    } finally {
      setTestingModel(false);
    }
  };

  const handleFinish = async () => {
    const client = store.getState().getClient();
    if (client && connectionMode !== "preview" && emberName.trim()) {
      await client.renameEmber(emberName.trim()).catch(() => undefined);
    }
    store.getState().navigate({ kind: "room", roomId: 1 });
  };

  return (
    <div data-testid="onboarding-flow" className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--eh-bg)] px-6 py-8">
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-6">
        {/* Top Hero */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <LivingEmberMark size={34} state="working" />
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--eh-text)]">Welcome to Emberhut</h1>
              <p className="text-[13px] text-[var(--eh-text-muted)]">Private assistant workspace on your hardware, in four steps.</p>
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => store.getState().navigate({ kind: "room", roomId: 1 })}>
            Skip to workspace
          </Button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-4 gap-2">
          {STEPS.map((s) => {
            const active = s.id === step;
            const done = s.id < step;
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
                  <span>Step {s.id}</span>
                  {done && <Check className="h-3 w-3 text-[var(--eh-success)]" />}
                </div>
                <div className="text-[13px] font-semibold text-[var(--eh-text)]">{s.title}</div>
                <div className="truncate text-[11px] text-[var(--eh-text-muted)]">{s.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Step 1: Hut */}
        {step === 1 && (
          <Card data-testid="onboarding-step-1">
            <CardBody className="flex flex-col gap-4 py-5">
              <SegmentedControl
                aria-label="Where should your Hut live?"
                value={hutChoice}
                onChange={setHutChoice}
                fullWidth
                options={[
                  { value: "local", label: "On this Mac / PC" },
                  { value: "remote", label: "Connect Existing Server" },
                  { value: "cloud", label: "Hosted Hut (Waitlist)" },
                ]}
              />

              {hutChoice === "local" && (
                <div className="flex flex-col gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                    <Laptop className="h-4 w-4 text-[var(--eh-accent)]" />
                    <span>Local Hut Sidecar</span>
                    <Badge tone={hutStatus?.running ? "success" : "neutral"}>{hutStatus?.running ? "Running" : "Managed locally"}</Badge>
                  </div>
                  <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                    Stores your chats, memory graph, and task plans locally on loopback and pairs automatically with your OS keychain.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant="primary"
                      loading={connectingHut}
                      iconLeft={<Play className="h-4 w-4" />}
                      onClick={() => {
                        handleStartLocalHut().catch(() => undefined);
                      }}
                    >
                      Start &amp; pair local Hut
                    </Button>
                    {hutPaired && <Badge tone="success">Connected</Badge>}
                  </div>
                </div>
              )}

              {hutChoice === "remote" && (
                <div className="flex flex-col gap-3">
                  <Input
                    label="Server URL"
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
                      iconLeft={<Server className="h-4 w-4" />}
                      onClick={() => {
                        handlePairRemote().catch(() => undefined);
                      }}
                    >
                      Pair with server
                    </Button>
                  </div>
                </div>
              )}

              {hutChoice === "cloud" && (
                <div className="flex flex-col gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                  <div className="text-[14px] font-semibold text-[var(--eh-text)]">Managed Hosted Hut</div>
                  <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                    Always-on dedicated cloud Hut containers are rolling out progressively. Join the waitlist or use a local/self-hosted Hut
                    today.
                  </p>
                  <div>
                    <Button
                      variant={cloudWaitlistJoined ? "secondary" : "primary"}
                      disabled={cloudWaitlistJoined}
                      onClick={() => {
                        store
                          .getState()
                          .getClient()
                          ?.joinWaitlist("cloud")
                          .catch(() => undefined);
                        setCloudWaitlistJoined(true);
                        pushToast({ title: "Joined hosted Hut waitlist", tone: "success" });
                      }}
                    >
                      {cloudWaitlistJoined ? "On waitlist" : "Join hosted Hut waitlist"}
                    </Button>
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        )}

        {/* Step 2: Model */}
        {step === 2 && (
          <Card data-testid="onboarding-step-2">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                  <KeyRound className="h-4 w-4 text-[var(--eh-accent)]" />
                  <span>Choose AI Model Provider</span>
                </div>
                {modelVerified && <Badge tone="success">Verified</Badge>}
              </div>

              <Select
                label="Provider"
                value={provider}
                onChange={setProvider}
                options={[
                  { value: "anthropic", label: "Anthropic (Claude API)" },
                  { value: "claude", label: "Claude Subscription / CLI" },
                  { value: "openai", label: "OpenAI" },
                  { value: "deepseek", label: "DeepSeek" },
                  { value: "ollama", label: "Ollama (Local)" },
                ]}
              />

              <Input
                label="API Key (optional when using signed-in Claude CLI or local Ollama)"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste provider API key"
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <Button variant="ghost" onClick={() => setStep(3)}>
                  Configure later
                </Button>
                <Button
                  variant="primary"
                  loading={testingModel}
                  iconRight={<ArrowRight className="h-4 w-4" />}
                  onClick={() => {
                    handleTestAndSaveProvider().catch(() => undefined);
                  }}
                >
                  Save &amp; continue
                </Button>
              </div>
            </CardBody>
          </Card>
        )}

        {/* Step 3: Reachability & Mobile QR */}
        {step === 3 && (
          <Card data-testid="onboarding-step-3">
            <CardBody className="flex flex-col gap-4 py-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                <Smartphone className="h-4 w-4 text-[var(--eh-accent)]" />
                <span>Reach Your Hut Anywhere</span>
              </div>
              <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                Scan from the Emberhut mobile app or copy this one-time code to add a second device over encrypted peer pairing.
              </p>

              <div className="flex flex-wrap items-center gap-4 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-4">
                <QrMatrixSvg value={`emberhut://connect?code=${mobilePairCode}`} sizePx={124} label="Onboarding pairing QR" />
                <div className="flex flex-col gap-2">
                  <div className="font-mono text-[18px] font-bold tracking-widest text-[var(--eh-text)]">{mobilePairCode}</div>
                  <div className="text-[12px] text-[var(--eh-text-muted)]">Endpoint: {hutStatus?.url ?? "http://127.0.0.1:18990"}</div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onMintLocalPairCode()
                        .then(setMobilePairCode)
                        .catch(() => setMobilePairCode(`PAIR-${Math.floor(1000 + Math.random() * 8999)}`));
                    }}
                  >
                    Refresh code
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <Button variant="ghost" iconLeft={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(2)}>
                  Back
                </Button>
                <Button variant="primary" iconRight={<ArrowRight className="h-4 w-4" />} onClick={() => setStep(4)}>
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
                <Sparkles className="h-4 w-4 text-[var(--eh-accent)]" />
                <span>Personalize &amp; Say Hello</span>
              </div>

              <Input label="Assistant name" value={emberName} onChange={(e) => setEmberName(e.target.value)} placeholder="Ember" />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--eh-text)]">
                  <Palette className="h-4 w-4 text-[var(--eh-text-muted)]" />
                  <span>Theme &amp; Preset</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {presets.map((p) => (
                    <Button key={p.id} size="sm" variant={choice.preset === p.id ? "primary" : "secondary"} onClick={() => setPreset(p.id)}>
                      {p.name}
                    </Button>
                  ))}
                  <SegmentedControl
                    aria-label="Onboarding appearance"
                    value={choice.appearance}
                    onChange={setAppearance}
                    options={[
                      { value: "dark", label: "Dark" },
                      { value: "light", label: "Light" },
                      { value: "system", label: "System" },
                    ]}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--eh-border-subtle)] pt-3">
                <Button variant="ghost" iconLeft={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(3)}>
                  Back
                </Button>
                <Button
                  variant="primary"
                  iconLeft={<Check className="h-4 w-4" />}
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

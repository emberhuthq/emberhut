import { useCallback, useEffect, useState } from "react";
import type {
  FocusConfigUpdate,
  FocusConfigView,
  FocusExtractionMode,
  FocusExtractionStatusView,
  FocusReadingMode,
  FocusRoomStateResponse,
  FocusTestResult,
} from "@/api/types.ts";
import { Button, Icon, type IconName, Input, cn } from "@/design-system/index.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

export const READING_MODES: readonly { mode: FocusReadingMode; label: string; line: string; icon: IconName }[] = [
  { mode: "auto_lite", label: "Auto · Ember Lite", line: "Ember Lite reads your messages for you.", icon: "sparkles" },
  { mode: "perceive_local", label: "Local · Perceive", line: "Reads messages on your own hut. Nothing is sent out.", icon: "cpu" },
  { mode: "custom_endpoint", label: "Custom model", line: "Use your own model with its address and key.", icon: "key" },
  { mode: "manual_and_tasks_only", label: "Tasks & Manual", line: "Only task plans and what you pin change Focus.", icon: "list-checks" },
];

/** The plain badge text for what is in effect (`llm_structured` is the older name for a custom model). */
export function readingMode(mode: FocusExtractionMode): (typeof READING_MODES)[number] {
  const key = mode === "llm_structured" ? "custom_endpoint" : mode;
  return READING_MODES.find((m) => m.mode === key) ?? READING_MODES[3]!;
}

/** Preview Mode data for the Focus rail and settings, loaded only when there is no hut. */
const STATUS: FocusExtractionStatusView = {
  mode: "auto_lite",
  configuredMode: "auto_lite",
  label: "Auto · Ember Lite",
  perceiveReady: false,
  structuredConfigured: false,
  abstainedTurns: 0,
};

export const PREVIEW_FOCUS_CONFIG: FocusConfigView = {
  mode: "auto_lite",
  liteUrl: "https://lite.emberhut.com/v1/chat/completions",
  signedIn: true,
  customUrl: null,
  customModel: null,
  customKeySaved: false,
  setByServer: false,
  perceiveReady: false,
  status: STATUS,
};

export const PREVIEW_FOCUS_TEST: FocusTestResult = {
  ok: true,
  mode: "auto_lite",
  message: "Ember Lite read a sample message in 840 ms.",
  latencyMs: 840,
};

export function previewFocusRoomState(roomId: number): FocusRoomStateResponse {
  const at = 1765000000;
  return {
    roomId,
    scopeId: `room:${roomId}`,
    activeFrameId: "release-notes",
    stack: ["release-notes"],
    returnStack: [],
    frames: [
      {
        id: "release-notes",
        title: "Alpha 14 release notes",
        summary: "Draft the notes and group the changelog by area.",
        status: "active",
        priority: 1,
        pinned: true,
        keywords: [],
        constraints: [],
        progress: 0.5,
        completedWeight: 2,
        totalWeight: 4,
        readyStepCount: 1,
        blockedStepCount: 0,
        descendantCount: 0,
        activation: 0.9,
        recentTurnCount: 3,
        updatedAt: at,
        origin: "semantic",
      },
    ],
    steps: ["Collect merged changes", "Group by area", "Write the summary", "Ask for approval"].map((title, i) => ({
      id: `s${i + 1}`,
      frameId: "release-notes",
      title,
      status: i < 2 ? "done" : i === 2 ? "doing" : "todo",
      weight: 1,
      ready: i === 2,
      blockedBy: i === 3 ? ["step:s3"] : [],
      updatedAt: at,
    })),
    edges: [],
    candidates: [],
    recentSignals: [],
    updatedAt: at,
    extraction: STATUS,
  };
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}

export interface FocusReadingConfigProps {
  /** Called with the new status after a change is saved. */
  onChanged?: (status: FocusExtractionStatusView) => void;
}

/** How Focus reads messages: a 1-click mode switch, the custom model form, and a Test button. */
export function FocusReadingConfig({ onChanged }: FocusReadingConfigProps) {
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const [config, setConfig] = useState<FocusConfigView | null>(null);
  const [picked, setPicked] = useState<FocusReadingMode | null>(null);
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<FocusTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback((next: FocusConfigView) => {
    setConfig(next);
    setPicked(next.mode);
    setUrl(next.customUrl ?? "");
    setModel(next.customModel ?? "");
    setKey("");
  }, []);

  useEffect(() => {
    if (!preview && !client) return undefined;
    let live = true;
    const load = preview || !client ? Promise.resolve(PREVIEW_FOCUS_CONFIG) : client.getFocusConfig();
    load
      .then((next) => {
        if (live) show(next);
      })
      .catch((err: unknown) => {
        if (live) setError(errText(err));
      });
    return () => {
      live = false;
    };
  }, [client, preview, show]);

  const customUpdate = (): FocusConfigUpdate => ({
    mode: "custom_endpoint",
    customUrl: url.trim() || null,
    customModel: model.trim() || null,
    ...(key.trim() ? { customKey: key.trim() } : {}),
  });

  const save = async (update: FocusConfigUpdate) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      let next: FocusConfigView;
      if (preview || !client) {
        const status = { ...config!.status, mode: update.mode, configuredMode: update.mode, label: readingMode(update.mode).label };
        next = { ...config!, mode: update.mode, status };
      } else {
        next = await client.setFocusConfig(update);
      }
      show(next);
      onChanged?.(next.status);
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const pick = (mode: FocusReadingMode) => {
    setPicked(mode);
    setResult(null);
    if (mode === config?.mode) return;
    if (mode !== "custom_endpoint" || config?.customUrl) {
      save(mode === "custom_endpoint" ? customUpdate() : { mode }).catch(() => undefined);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setResult(null);
    try {
      const dirty = picked === "custom_endpoint" && (url !== (config?.customUrl ?? "") || model !== (config?.customModel ?? "") || key);
      const res = preview || !client ? PREVIEW_FOCUS_TEST : await client.testFocusConfig(dirty ? customUpdate() : undefined);
      setResult(res);
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      setTesting(false);
    }
  };

  if (!config) {
    return (
      <div data-testid="focus-reading-config" className="text-caption text-[var(--eh-text-muted)]">
        {error ?? (client || preview ? "Loading…" : "Connect to your hut to change this.")}
      </div>
    );
  }

  const locked = config.setByServer;

  return (
    <div data-testid="focus-reading-config" className="flex flex-col gap-2.5">
      {locked && (
        <p className="text-caption leading-snug text-[var(--eh-text-muted)]">
          This hut was started with its own Focus settings, so they can&apos;t be changed here.
        </p>
      )}
      <div role="radiogroup" aria-label="How Focus reads your messages" className="flex flex-col gap-1">
        {READING_MODES.map((opt) => {
          const selected = opt.mode === picked;
          return (
            <button
              key={opt.mode}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={busy || locked}
              onClick={() => pick(opt.mode)}
              className={cn(
                "flex w-full items-start gap-2 rounded-[var(--eh-radius-row)] px-2.5 py-1.5 text-left transition-colors",
                selected ? "bg-[var(--eh-selected-bg)]" : "enabled:hover:bg-[var(--eh-hover)]",
              )}
            >
              <Icon
                name={opt.icon}
                className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", selected ? "text-[var(--eh-accent)]" : "text-[var(--eh-text-faint)]")}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-caption font-medium text-[var(--eh-text)]">{opt.label}</span>
                <span className="text-micro leading-snug text-[var(--eh-text-muted)]">{opt.line}</span>
              </span>
              {selected && <Icon name="check" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" />}
            </button>
          );
        })}
      </div>

      {picked === "auto_lite" && (
        <p className={cn("text-micro leading-snug", config.signedIn ? "text-[var(--eh-text-faint)]" : "text-[var(--eh-warn)]")}>
          {config.signedIn ? `Uses ${config.liteUrl}` : "Sign in to your Emberhut account to turn this on."}
        </p>
      )}
      {picked === "perceive_local" && !config.perceiveReady && (
        <p className="text-micro leading-snug text-[var(--eh-warn)]">Turn on Perceive in Connections first.</p>
      )}

      {picked === "custom_endpoint" && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save(customUpdate()).catch(() => undefined);
          }}
        >
          {(
            [
              ["Address", url, setUrl, "https://example.com/v1/chat/completions"],
              ["Model", model, setModel, "Model name"],
              ["Key", key, setKey, config.customKeySaved ? "Saved. Leave blank to keep it" : "Optional"],
            ] as const
          ).map(([label, value, set, placeholder]) => (
            <Input
              key={label}
              inputSize="sm"
              label={label}
              placeholder={placeholder}
              value={value}
              onChange={(e) => set(e.target.value)}
              disabled={busy || locked}
              {...(label === "Key" ? { type: "password", autoComplete: "off" } : {})}
            />
          ))}
          <div className="flex justify-end">
            <Button size="sm" variant="primary" type="submit" loading={busy} disabled={locked || !url.trim()}>
              Save
            </Button>
          </div>
        </form>
      )}

      <div className="flex items-center gap-2 border-t border-[var(--eh-border-subtle)] pt-2">
        <Button
          size="sm"
          variant="secondary"
          loading={testing}
          iconLeft={<Icon name="play" className="h-3 w-3" />}
          onClick={() => {
            runTest().catch(() => undefined);
          }}
        >
          Test
        </Button>
        {result && (
          <span
            role="status"
            className={cn(
              "flex min-w-0 items-start gap-1.5 text-caption leading-snug",
              result.ok ? "text-[var(--eh-success)]" : "text-[var(--eh-danger-text)]",
            )}
          >
            <Icon name={result.ok ? "check-circle" : "alert-circle"} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{result.message}</span>
          </span>
        )}
      </div>
      {error && <p className="text-caption leading-snug text-[var(--eh-danger-text)]">{error}</p>}
    </div>
  );
}

export default FocusReadingConfig;

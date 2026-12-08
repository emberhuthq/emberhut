import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EngineSetupJob, EngineSetupStep, SetupEngine, UnavailableModel } from "@/api/types.ts";
import { Button, Dialog, Icon, type IconName, cn } from "@/design-system/index.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const POLL_MS = 1200;
const PREVIEW_STEP_MS = 4000;
const MAX_POLL_FAILURES = 5;
const ENGINE_NAME: Record<SetupEngine, string> = { acp: "Gemini", claude: "Claude" };

const STEP_LOOK: Record<EngineSetupStep["state"], { icon: IconName; className: string }> = {
  done: { icon: "check-circle", className: "text-[var(--eh-success)]" },
  doing: { icon: "loader", className: "animate-spin text-[var(--eh-accent)]" },
  todo: { icon: "circle", className: "text-[var(--eh-text-faint)]" },
  failed: { icon: "x-circle", className: "text-[var(--eh-danger)]" },
  skipped: { icon: "minus-circle", className: "text-[var(--eh-text-faint)]" },
};

export function setupEngineFor(item: UnavailableModel): SetupEngine {
  return item.missingEngine ?? (item.model.toLowerCase().startsWith("gemini") ? "acp" : "claude");
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}

/** Preview Mode: a job that walks through its steps on a timer, with no hut behind it. */
function previewJob(device: string, engine: SetupEngine, startedMs: number): EngineSetupJob {
  const titles = [
    `Checking ${device}`,
    `Installing ${engine === "acp" ? "Gemini CLI" : "Claude Code"}`,
    "Configuring device",
    "Verifying",
    "Ready",
  ];
  const at = 1 + Math.floor((Date.now() - startedMs) / PREVIEW_STEP_MS);
  const ready = at >= titles.length - 1;
  return {
    jobId: "preview",
    machine: "preview",
    deviceLabel: device,
    engine,
    state: ready ? "ready" : "running",
    steps: titles.map((title, i) => ({
      id: ["check", "install", "configure", "verify", "finish"][i]!,
      title,
      state: ready || i < at ? "done" : i === at ? "doing" : "todo",
    })),
    startedAt: new Date(startedMs).toISOString(),
  };
}

export interface EngineSetupSheetProps {
  roomId: number;
  item: UnavailableModel;
  onClose: () => void;
}

/** Guided setup for a model whose engine is missing on a device: installs it for the owner and shows each step live. */
export function EngineSetupSheet({ roomId, item, onClose }: EngineSetupSheetProps) {
  const store = useWorkspaceStoreApi();
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const engine = setupEngineFor(item);
  const name = ENGINE_NAME[engine];
  const device = item.deviceLabel ?? "this device";
  const [job, setJob] = useState<EngineSetupJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [tick, setTick] = useState(0);
  const failures = useRef(0);
  const previewStart = useRef(0);

  const polling = job?.state === "running" || job?.state === "sign_in";
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) onClose();
    },
    [onClose],
  );

  useEffect(() => {
    if (!job || !polling) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      const next = preview
        ? Promise.resolve(previewJob(device, engine, previewStart.current))
        : client
          ? client.getEngineSetup(job.machine, job.jobId)
          : Promise.reject(new Error("Connect to your hut to finish setting up."));
      next
        .then((j) => {
          if (!live) return;
          failures.current = 0;
          setJob(j);
          setTick((t) => t + 1);
        })
        .catch((err: unknown) => {
          if (!live) return;
          failures.current += 1;
          if (failures.current >= MAX_POLL_FAILURES) setError(errText(err));
          else setTick((t) => t + 1);
        });
    }, POLL_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, device, engine, job, polling, preview, tick]);

  const ready = job?.state === "ready";
  useEffect(() => {
    if (ready)
      store
        .getState()
        .loadRuntimeDetails(roomId)
        .catch(() => undefined);
  }, [ready, roomId, store]);

  const start = async () => {
    setStarting(true);
    setError(null);
    failures.current = 0;
    try {
      if (preview) {
        previewStart.current = Date.now();
        setJob(previewJob(device, engine, previewStart.current));
      } else if (client && item.machine) {
        setJob(await client.startEngineSetup(item.machine, engine));
      } else {
        throw new Error("Connect to your hut to set this up.");
      }
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      setStarting(false);
    }
  };

  const switchToFallback = async () => {
    if (!item.fallbackMachine) return;
    setSwitching(true);
    setError(null);
    const target = store.getState().runtime.target?.target;
    try {
      await store
        .getState()
        .setRoomTarget(roomId, { target: { machine: item.fallbackMachine, cwd: typeof target === "object" ? target.cwd : "." } });
      onClose();
    } catch (err: unknown) {
      setError(errText(err));
      setSwitching(false);
    }
  };

  const fallback = item.fallbackMachine && !ready && (
    <Button
      variant="secondary"
      loading={switching}
      onClick={() => {
        switchToFallback().catch(() => undefined);
      }}
    >
      Use {item.fallbackLabel ?? item.fallbackMachine} instead
    </Button>
  );

  const signInUrl = job?.state === "sign_in" ? job.signInUrl : null;
  const retry = job?.state === "failed" || Boolean(error && job);
  const busy = !ready && !signInUrl && (starting || (polling && !retry));
  const primary = (
    <Button
      variant="primary"
      loading={busy}
      disabled={busy || (!preview && !item.machine && !ready)}
      onClick={() => {
        if (ready) onClose();
        else if (signInUrl)
          getDesktopBridge()
            .shell.openExternal(signInUrl)
            .catch(() => undefined);
        else start().catch(() => undefined);
      }}
    >
      {ready ? "Done" : signInUrl ? "Sign in" : retry ? "Try again" : polling ? "Setting up…" : "Set up automatically"}
    </Button>
  );

  const note = ready
    ? {
        tone: "text-[var(--eh-success)]",
        icon: "check-circle" as const,
        text: job?.message || `${name} is ready on ${device}. You can pick it now.`,
      }
    : job?.state === "sign_in"
      ? {
          tone: "text-[var(--eh-text-muted)]",
          icon: "info" as const,
          text: job.message || `Sign in to ${name} in your browser to finish. This updates by itself.`,
        }
      : job?.state === "failed" || error
        ? {
            tone: "text-[var(--eh-danger-text)]",
            icon: "alert-circle" as const,
            text: (job?.state === "failed" && job.message) || error || "Setup stopped.",
          }
        : null;

  return createPortal(
    <Dialog
      open
      size="sm"
      onOpenChange={onOpenChange}
      title={item.why || `${name} isn't set up on ${device} yet`}
      description={`Ember can install and configure it automatically — you won't need a terminal.`}
      footer={
        <>
          {fallback}
          {primary}
        </>
      }
    >
      <div data-testid="engine-setup-sheet" data-state={job?.state ?? "idle"} className="flex flex-col gap-3">
        {job && (
          <ol aria-label="Setup steps" className="flex flex-col gap-1">
            {job.steps.map((step) => {
              const look = STEP_LOOK[step.state];
              return (
                <li
                  key={step.id}
                  data-state={step.state}
                  className={cn("flex items-start gap-2 px-1.5 py-1", step.state === "todo" && "opacity-70")}
                >
                  <Icon name={look.icon} className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", look.className)} />
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        "text-caption leading-snug",
                        step.state === "todo" ? "text-[var(--eh-text-muted)]" : "text-[var(--eh-text)]",
                      )}
                    >
                      {step.title}
                    </div>
                    {step.detail && <div className="text-micro text-[var(--eh-text-faint)]">{step.detail}</div>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {note && (
          <p role="status" className={cn("flex items-start gap-1.5 text-caption leading-snug", note.tone)}>
            <Icon name={note.icon} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{note.text}</span>
          </p>
        )}
      </div>
    </Dialog>,
    document.body,
  );
}

export default EngineSetupSheet;

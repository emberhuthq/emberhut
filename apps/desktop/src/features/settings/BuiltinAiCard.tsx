import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { BuiltinAiMode, BuiltinAiTestResult, BuiltinAiUpdate, BuiltinAiView } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, Icon, Input, cn } from "@/design-system/index.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { BUILTIN_AI_CARD_ID, takeBuiltinAiReveal } from "./builtinAiReveal.ts";

const CHOICES: readonly { mode: BuiltinAiMode; title: string; line: string }[] = [
  { mode: "ember_lite", title: "Ember Lite", line: "Included, stateless, zero retention — works out of the box." },
  { mode: "local", title: "Local on this device", line: "Runs privately on your device. Nothing is sent out." },
  { mode: "custom", title: "Your own model", line: "Any OpenAI-compatible address, with a model and an optional key." },
  { mode: "off", title: "Manual only (Off)", line: "No background AI calls. Focus follows task plans and pins only." },
];

/** Preview Mode answers, used only when there is no server. */
const PREVIEW_VIEW: BuiltinAiView = {
  mode: "ember_lite",
  inEffect: "ember_lite",
  liteUrl: "https://lite.emberhut.com",
  signedIn: true,
  localReady: false,
  customKeySaved: false,
  setByServer: false,
};
const PREVIEW_TEST: BuiltinAiTestResult = {
  ok: true,
  mode: "ember_lite",
  message: "Ember Lite read a sample message in 840 ms.",
  latencyMs: 840,
};

export interface ChoiceRowProps {
  selected: boolean;
  disabled?: boolean;
  className?: string | false;
  testId?: string;
  onClick: () => void;
  children: ReactNode;
}

/** One radio choice in a settings card: a dot, then its text. */
export function ChoiceRow({ selected, disabled, className, testId, onClick, children }: ChoiceRowProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "flex w-full items-start gap-3 rounded-[var(--eh-radius-md)] border p-3 text-left transition-colors",
        selected
          ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
          : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:border-[var(--eh-border)] hover:bg-[var(--eh-surface-raised)]",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
          selected ? "border-[var(--eh-accent)] bg-[var(--eh-accent)]" : "border-[var(--eh-border)]",
        )}
      >
        {selected && <span className="h-1.5 w-1.5 rounded-full bg-[var(--eh-on-accent)]" />}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </button>
  );
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}

/** Settings › Privacy & Notifications: how the built-in services (Focus, Memory, Guided Setup) run, with one Test. */
export function BuiltinAiCard() {
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const [view, setView] = useState<BuiltinAiView | null>(null);
  const [picked, setPicked] = useState<BuiltinAiMode | null>(null);
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<BuiltinAiTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [glow, setGlow] = useState(takeBuiltinAiReveal);
  const cardRef = useRef<HTMLDivElement>(null);

  const show = useCallback((next: BuiltinAiView) => {
    setView(next);
    setPicked(next.mode);
    setUrl(next.customUrl ?? "");
    setModel(next.customModel ?? "");
    setKey("");
  }, []);

  useEffect(() => {
    if (!preview && !client) return undefined;
    let live = true;
    Promise.resolve()
      .then(() => (preview || !client ? PREVIEW_VIEW : client.getBuiltinAi()))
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

  useEffect(() => {
    if (!glow) return undefined;
    cardRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    const timer = setTimeout(() => setGlow(false), 1800);
    return () => clearTimeout(timer);
  }, [glow]);

  const customUpdate = (): BuiltinAiUpdate => ({
    mode: "custom",
    customUrl: url.trim() || null,
    customModel: model.trim() || null,
    ...(key.trim() ? { customKey: key.trim() } : {}),
  });

  const save = async (update: BuiltinAiUpdate) => {
    if (!view) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      show(preview || !client ? { ...view, mode: update.mode, inEffect: update.mode, hint: null } : await client.setBuiltinAi(update));
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const pick = (mode: BuiltinAiMode) => {
    setPicked(mode);
    setResult(null);
    if (mode === view?.mode) return;
    if (mode !== "custom") save({ mode }).catch(() => undefined);
    else if (view?.customUrl) save(customUpdate()).catch(() => undefined);
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setResult(null);
    try {
      // Your own model tests what is in the form, saved or not.
      setResult(preview || !client ? PREVIEW_TEST : await client.testBuiltinAi(picked === "custom" ? customUpdate() : undefined));
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      setTesting(false);
    }
  };

  const locked = view?.setByServer ?? false;

  return (
    <Card
      ref={cardRef}
      id={BUILTIN_AI_CARD_ID}
      data-testid="settings-builtin-ai-card"
      className={cn(glow && "ring-2 ring-[var(--eh-accent)]")}
    >
      <CardBody className="flex flex-col gap-3 py-3.5">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 text-list font-semibold text-[var(--eh-text)]">
            <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" />
            <span>Built-in AI &amp; Privacy</span>
          </div>
          <p className="text-caption text-[var(--eh-text-muted)]">
            Choose how Emberhut&apos;s built-in services (Focus, Memory, Guided Setup) run.
          </p>
        </div>

        {!view ? (
          <p className="text-caption text-[var(--eh-text-muted)]">
            {error ?? (client || preview ? "Loading…" : "Connect to change this.")}
          </p>
        ) : (
          <>
            {locked && (
              <p className="text-caption text-[var(--eh-text-muted)]">
                This was set when the server started, so it can&apos;t be changed here.
              </p>
            )}
            <div role="radiogroup" aria-label="Built-in AI" className="flex flex-col gap-2">
              {CHOICES.map((choice) => {
                const selected = choice.mode === picked;
                return (
                  <ChoiceRow key={choice.mode} selected={selected} disabled={busy || locked} onClick={() => pick(choice.mode)}>
                    <span className="flex flex-wrap items-baseline gap-1.5">
                      <span className="flex items-center gap-1.5 text-list font-semibold text-[var(--eh-text)]">
                        {choice.title}
                        {choice.mode === "ember_lite" && <Badge tone="neutral">Default</Badge>}
                      </span>
                      <span className="text-caption text-[var(--eh-text-muted)]">{choice.line}</span>
                    </span>
                  </ChoiceRow>
                );
              })}
            </div>

            {picked === "custom" && (
              <form
                data-testid="builtin-ai-custom-form"
                className="flex flex-col gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  save(customUpdate()).catch(() => undefined);
                }}
              >
                {(
                  [
                    ["Address", url, setUrl, "https://example.com/v1/chat/completions"],
                    ["Model", model, setModel, "Model name"],
                    ["Key", key, setKey, view.customKeySaved ? "Saved. Leave blank to keep it" : "Optional"],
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

            {view.hint && (
              <p data-testid="builtin-ai-hint" className="text-caption text-[var(--eh-warn-text)]">
                {view.hint}
              </p>
            )}

            <div className="flex items-center gap-3 border-t border-[var(--eh-border-subtle)] pt-3">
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
                    "flex min-w-0 items-center gap-1.5 text-caption",
                    result.ok ? "text-[var(--eh-success)]" : "text-[var(--eh-danger-text)]",
                  )}
                >
                  <Icon name={result.ok ? "check-circle" : "alert-circle"} className="h-3.5 w-3.5 shrink-0" />
                  <span>{result.message}</span>
                </span>
              )}
            </div>
            {error && <p className="text-caption text-[var(--eh-danger-text)]">{error}</p>}
          </>
        )}
      </CardBody>
    </Card>
  );
}

export default BuiltinAiCard;

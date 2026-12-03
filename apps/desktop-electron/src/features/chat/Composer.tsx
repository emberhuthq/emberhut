import { ArrowUp, Check, Loader2, Mic, Paperclip, Quote, Reply, Square, X, Zap } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import type { BusySendMode, ChatFile } from "@/api/types.ts";
import { Badge, Button, Chip, IconButton, Textarea, Tooltip, cn, useToast } from "@/design-system/index.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import type { ComposerAttachment } from "@/state/workspaceStore.ts";

const EMPTY_ATTACHMENTS: readonly ComposerAttachment[] = [];

export interface ComposerProps {
  roomId: number;
  roomName: string;
  isWorking: boolean;
  voiceSupported: boolean;
  onPickFilesRequest?: () => Promise<void>;
}

function classifyKind(name: string, mime?: string): ChatFile["kind"] {
  const lower = name.toLowerCase();
  if (mime?.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/.test(lower)) return "image";
  if (mime?.startsWith("video/") || /\.(mp4|mov|webm|mkv)$/.test(lower)) return "video";
  return "file";
}

/** Auto-growing composer supporting attachments, paste upload, dictation recording, reply/quote chips, and Queue/Interrupt mode. */
export function Composer({ roomId, roomName, isWorking, voiceSupported }: ComposerProps) {
  const store = useWorkspaceStoreApi();
  const bridge = getDesktopBridge();
  const { pushToast } = useToast();

  const draft = useWorkspace((s) => s.drafts[roomId] ?? "");
  const reply = useWorkspace((s) => s.replyTargets[roomId] ?? null);
  const attachments = useWorkspace((s) => s.attachments[roomId] ?? EMPTY_ATTACHMENTS);
  const sending = useWorkspace((s) => Boolean(s.sendingRooms[roomId]));
  const busySendMode = useWorkspace((s) => s.busySendMode);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleAttachButton = async () => {
    const picked = await bridge.files.pick({ multiple: true }).catch(() => []);
    if (picked.length > 0) {
      for (const p of picked) {
        const content = await bridge.files.readPicked(p.path).catch(() => null);
        if (content) {
          await store
            .getState()
            .uploadAndAttach(roomId, content.bytes, content.name, classifyKind(content.name, content.mimeType), content.mimeType);
        }
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleWebFileInput = async (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      await store.getState().uploadAndAttach(roomId, file, file.name, classifyKind(file.name, file.type), file.type || undefined);
    }
  };

  const handlePaste = async (e: ClipboardEvent<HTMLDivElement>) => {
    const files = e.clipboardData?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    for (const file of Array.from(files)) {
      const name = file.name || `pasted-${Date.now()}.png`;
      await store.getState().uploadAndAttach(roomId, file, name, classifyKind(name, file.type), file.type || "image/png");
    }
  };

  const startDictation = async () => {
    if (!voiceSupported) {
      pushToast({ title: "Voice dictation unavailable", description: "Server does not advertise speech transcription.", tone: "warn" });
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      pushToast({ title: "Microphone unavailable", description: "Audio capture is unsupported in this runtime.", tone: "warn" });
      return;
    }
    try {
      const micStatus = await bridge.shell.requestMicrophone();
      if (micStatus === "denied" || micStatus === "restricted") {
        pushToast({
          title: "Microphone access denied",
          description: "Allow microphone access for Emberhut in system privacy settings.",
          tone: "danger",
        });
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) audioChunksRef.current.push(evt.data);
      };
      recorder.start();
      setRecordSecs(0);
      setRecording(true);
      timerRef.current = setInterval(() => setRecordSecs((s) => s + 1), 1000);
    } catch (err) {
      pushToast({
        title: "Microphone access denied",
        description: err instanceof Error ? err.message : "Could not open microphone",
        tone: "danger",
      });
    }
  };

  const cancelDictation = () => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    setRecording(false);
    setRecordSecs(0);
  };

  const finishDictation = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) {
      cancelDictation();
      return;
    }
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    setTranscribing(true);

    recorder.onstop = () => {
      const mime = recorder.mimeType || "audio/webm";
      const blob = new Blob(audioChunksRef.current, { type: mime });
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;

      const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm";
      const st = store.getState().state;
      const hintWords = Array.from(
        new Set(
          [roomName, ...(st?.rooms?.map((r) => r.name) ?? []), ...(st?.projects?.slice(0, 12).map((p) => p.name) ?? [])]
            .map((w) => w.trim())
            .filter((w) => w.length >= 2 && w.length <= 40),
        ),
      ).slice(0, 20);

      store
        .getState()
        .transcribeAudio(blob, `dictation-${Date.now()}.${ext}`, hintWords)
        .then((transcript) => {
          const clean = transcript.trim();
          if (clean) {
            const cur = store.getState().drafts[roomId] ?? "";
            store.getState().setDraft(roomId, cur ? `${cur.trimEnd()} ${clean}` : clean);
          }
        })
        .catch((err) => {
          pushToast({
            title: "Transcription failed",
            description: err instanceof Error ? err.message : "Speech recognition error",
            tone: "danger",
          });
        })
        .finally(() => setTranscribing(false));
    };
    recorder.stop();
  };

  const toggleBusyMode = () => {
    const next: BusySendMode = busySendMode === "queue" ? "interrupt" : "queue";
    store
      .getState()
      .setBusySendMode(next)
      .catch((err) => {
        pushToast({
          title: "Could not change send mode",
          description: err instanceof Error ? err.message : "Request failed",
          tone: "danger",
        });
      });
  };

  const hasReadyUpload = attachments.some((a) => Boolean(a.uploaded));
  const uploadingAny = attachments.some((a) => a.uploading);
  const canSubmit = (draft.trim().length > 0 || hasReadyUpload) && !sending && !uploadingAny;

  const submitLabel = !isWorking ? "Send" : busySendMode === "interrupt" ? "Interrupt & send" : "Queue";

  return (
    <div
      onPaste={(e) => {
        handlePaste(e).catch(() => undefined);
      }}
      className="shrink-0 bg-[var(--eh-surface)] px-4 pt-1.5 pb-4"
    >
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-2 rounded-[16px] border border-[var(--eh-border)] bg-[var(--eh-bg)] p-2 shadow-[var(--eh-shadow-sm)] focus-within:border-[var(--eh-accent)] focus-within:ring-2 focus-within:ring-[var(--eh-focus-ring)]">
        {/* Quoted Excerpt or Reply Banner */}
        {reply && (
          <div
            data-testid="composer-reply-chip"
            className="flex items-start justify-between gap-2 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-3 py-1.5"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              {reply.quotedExcerpt ? (
                <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />
              ) : (
                <Reply className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-[var(--eh-accent)]">
                  {reply.quotedExcerpt
                    ? `Quoting excerpt from ${reply.mine ? "your message" : `#${reply.messageId}`}`
                    : `Replying to ${reply.mine ? "your message" : `#${reply.messageId}`}`}
                </div>
                <div className={cn("truncate text-[12px] text-[var(--eh-text-muted)]", reply.quotedExcerpt && "italic")}>
                  {reply.quotedExcerpt ?? reply.previewText}
                </div>
              </div>
            </div>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Clear reply quote"
              icon={<X className="h-3.5 w-3.5" />}
              onClick={() => store.getState().setReplyTarget(roomId, null)}
            />
          </div>
        )}

        {/* Attachments */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-1.5 pt-0.5">
            {attachments.map((att) => (
              <Chip
                key={att.id}
                label={att.uploading ? `${att.name} (uploading…)` : att.error ? `${att.name} (failed)` : att.name}
                selected={att.uploading}
                onRemove={() => store.getState().removeAttachment(roomId, att.id)}
                removeLabel={`Remove ${att.name}`}
                className={att.error ? "border-[var(--eh-danger)] text-[var(--eh-danger)]" : undefined}
              />
            ))}
          </div>
        )}

        {/* Active Recording Row OR Input Row */}
        {recording ? (
          <div data-testid="dictation-recording-bar" className="flex items-center justify-between gap-3 px-2 py-1.5">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Cancel dictation"
              icon={<X className="h-4 w-4" />}
              onClick={cancelDictation}
            />
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--eh-danger)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--eh-danger)]" />
              <span>Recording</span>
              <span className="font-mono tabular-nums">
                {Math.floor(recordSecs / 60)}:{String(recordSecs % 60).padStart(2, "0")}
              </span>
            </div>
            <Button size="sm" variant="primary" iconLeft={<Check className="h-3.5 w-3.5" />} onClick={finishDictation}>
              Transcribe
            </Button>
          </div>
        ) : (
          <div className="flex items-end gap-1.5 px-0.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              aria-hidden="true"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files;
                handleWebFileInput(picked).catch(() => undefined);
                e.currentTarget.value = "";
              }}
            />

            <Tooltip content="Attach files">
              <IconButton
                size="md"
                variant="ghost"
                aria-label="Attach files"
                onClick={() => {
                  handleAttachButton().catch(() => undefined);
                }}
                icon={<Paperclip className="h-4 w-4" />}
              />
            </Tooltip>

            <Textarea
              data-testid="composer-input"
              aria-label={`Message ${roomName}`}
              placeholder={isWorking ? `Send next prompt (${busySendMode})…` : `Message ${roomName}…`}
              rows={1}
              maxRows={6}
              value={draft}
              onChange={(e) => store.getState().setDraft(roomId, e.target.value)}
              onSubmitEnter={() => {
                store
                  .getState()
                  .sendMessage(roomId)
                  .catch(() => undefined);
              }}
              className="flex-1 [&_textarea]:min-h-[32px] [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-1 [&_textarea]:py-[6px] [&_textarea]:leading-[20px] [&_textarea]:focus:ring-0"
            />

            <Tooltip content={transcribing ? "Transcribing…" : "Voice dictation"}>
              <IconButton
                size="md"
                variant="ghost"
                aria-label="Dictate"
                disabled={transcribing}
                onClick={() => {
                  startDictation().catch(() => undefined);
                }}
                icon={transcribing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
              />
            </Tooltip>

            {isWorking && (
              <>
                <Tooltip content="Stop current turn">
                  <Button
                    size="md"
                    variant="danger"
                    data-testid="stop-turn-button"
                    iconLeft={<Square className="h-3 w-3 fill-current" />}
                    onClick={() => {
                      store
                        .getState()
                        .interruptTurn(roomId)
                        .catch((err) => {
                          pushToast({
                            title: "Could not stop turn",
                            description: err instanceof Error ? err.message : "Request failed",
                            tone: "danger",
                          });
                        });
                    }}
                  >
                    Stop
                  </Button>
                </Tooltip>

                <Tooltip
                  content={
                    busySendMode === "queue"
                      ? "Sending while busy queues behind the active turn (click to switch to Interrupt)"
                      : "Sending while busy interrupts the active turn immediately (click to switch to Queue)"
                  }
                >
                  <button
                    type="button"
                    data-testid="busy-send-mode-toggle"
                    onClick={toggleBusyMode}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] border px-2 text-[11.5px] font-medium transition-colors",
                      busySendMode === "interrupt"
                        ? "border-[var(--eh-warn)] bg-[var(--eh-warn-soft)] text-[var(--eh-warn)]"
                        : "border-[var(--eh-border)] bg-[var(--eh-surface)] text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)]",
                    )}
                  >
                    <Zap className="h-3 w-3" aria-hidden="true" />
                    <span>{busySendMode === "interrupt" ? "Interrupt mode" : "Queue mode"}</span>
                  </button>
                </Tooltip>
              </>
            )}

            <Button
              size="md"
              variant="primary"
              data-testid="send-message-button"
              disabled={!canSubmit}
              loading={sending}
              iconLeft={<ArrowUp className="h-3.5 w-3.5" />}
              onClick={() => {
                store
                  .getState()
                  .sendMessage(roomId)
                  .catch(() => undefined);
              }}
            >
              {submitLabel}
            </Button>
          </div>
        )}

        {/* Busy mode indicator when idle so setting stays discoverable */}
        {!isWorking && busySendMode === "interrupt" && (
          <div className="flex items-center justify-end gap-2 px-1.5 text-[11px] text-[var(--eh-text-faint)]">
            <Badge tone="warn" variant="soft">
              Busy send: Interrupt
            </Badge>
            <button type="button" onClick={toggleBusyMode} className="underline hover:text-[var(--eh-text)]">
              Switch to Queue
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

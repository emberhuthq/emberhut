import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import type { BusySendMode, ChatFile } from "@/api/types.ts";
import { Button, Chip, IconButton, Textarea, Tooltip, cn, useToast, Icon } from "@/design-system/index.ts";
import { isHeicFile } from "@/features/fileViewer/heicClient.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import type { ComposerAttachment, ReplyTarget } from "@/state/workspaceStore.ts";
import { ContextIndicator } from "./ContextIndicator.tsx";
import { RuntimeCapsule } from "./RuntimeCapsule.tsx";

const EMPTY_ATTACHMENTS: readonly ComposerAttachment[] = [];
const EMPTY_REPLIES: readonly ReplyTarget[] = [];

export interface ComposerProps {
  roomId: number;
  roomName: string;
  isMac?: boolean;
  isWorking: boolean;
  voiceSupported: boolean;
  onPickFilesRequest?: () => Promise<void>;
}

export function classifyAttachmentKind(name: string, mime?: string): ChatFile["kind"] {
  const lower = name.toLowerCase();
  if (mime?.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|heic|heif|avif|bmp)$/.test(lower)) return "image";
  if (mime?.startsWith("video/") || /\.(mp4|mov|webm|mkv)$/.test(lower)) return "video";
  return "file";
}

function nonImageAttachmentIcon(att: ComposerAttachment) {
  let name: "loader" | "alert-circle" | "play" | "image-plus" | "file-code" | "file-text" = "file-text";
  let weight: "regular" | "duotone" = "duotone";
  let extraClass = "text-[var(--eh-text-muted)]";

  if (att.uploading) {
    name = "loader";
    weight = "regular";
    extraClass = "animate-spin";
  } else if (att.error) {
    name = "alert-circle";
    weight = "regular";
    extraClass = "text-[var(--eh-danger)]";
  } else if (att.kind === "video") {
    name = "play";
  } else if (att.kind === "image") {
    name = "image-plus";
  } else if (/\.(ts|tsx|js|jsx|mjs|cjs|rs|py|cs|go|json|html|css|sh|yml|yaml|toml)$/i.test(att.name)) {
    name = "file-code";
  }

  return <Icon name={name} weight={weight} className={cn("h-3.5 w-3.5", extraClass)} aria-hidden="true" />;
}

function ComposerAttachmentItem({ attachment, onRemove }: { attachment: ComposerAttachment; onRemove: () => void }) {
  const isHeic = isHeicFile(attachment.name, attachment.mimeType);
  const thumbSrc = attachment.kind === "image" ? attachment.previewUrl || (!isHeic ? attachment.uploaded?.url : null) || null : null;
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [thumbSrc]);

  const tooltipText = attachment.error
    ? `${attachment.name} — ${attachment.error}`
    : attachment.uploading
      ? `${attachment.name} (uploading…)`
      : attachment.name;

  if (attachment.kind === "image" && thumbSrc && !imgError) {
    return (
      <Tooltip content={tooltipText}>
        <div data-testid="composer-attachment-image" className="relative h-[68px] w-[68px] shrink-0">
          <div
            className={cn(
              "relative h-full w-full overflow-hidden rounded-[10px] border bg-[var(--eh-surface-raised)] shadow-[var(--eh-shadow-xs)] transition-colors duration-150",
              attachment.error ? "border-[var(--eh-danger)]" : "border-[var(--eh-border)]",
            )}
          >
            <img
              src={thumbSrc}
              alt={attachment.name}
              draggable={false}
              onError={() => setImgError(true)}
              className={cn("h-full w-full object-cover transition-opacity duration-150", attachment.uploading && "opacity-70")}
            />
            {attachment.uploading && (
              <div
                data-testid="attachment-uploading-overlay"
                className="absolute inset-0 flex items-center justify-center bg-[var(--eh-overlay)]"
              >
                <Icon name="loader" className="h-4 w-4 animate-spin text-white" aria-hidden="true" />
                <span className="sr-only">Uploading {attachment.name}</span>
              </div>
            )}
            {!attachment.uploading && attachment.error && (
              <div
                data-testid="attachment-error-badge"
                className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-0.5 bg-[var(--eh-danger)] px-1 py-0.5 text-[10px] font-semibold leading-none text-[var(--eh-on-status)]"
              >
                <Icon name="alert-circle" className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Failed</span>
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label={`Remove ${attachment.name}`}
            onClick={onRemove}
            className="absolute -top-1.5 -right-1.5 z-20 inline-flex h-5 w-5 items-center justify-center rounded-full border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] text-[var(--eh-text-muted)] shadow-[var(--eh-shadow-sm)] transition-colors duration-150 hover:border-[var(--eh-outline)] hover:bg-[var(--eh-surface-raised)] hover:text-[var(--eh-text)]"
          >
            <Icon name="x" weight="bold" className="h-2.5 w-2.5" aria-hidden="true" />
          </button>
        </div>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltipText}>
      <span data-testid="composer-attachment-file" className="inline-flex max-w-[240px]">
        <Chip
          leading={nonImageAttachmentIcon(attachment)}
          label={
            attachment.uploading ? `${attachment.name} (uploading…)` : attachment.error ? `${attachment.name} (failed)` : attachment.name
          }
          selected={attachment.uploading}
          onRemove={onRemove}
          removeLabel={`Remove ${attachment.name}`}
          className={cn(
            "max-w-full",
            attachment.error && "border-[var(--eh-danger)] bg-[var(--eh-danger-soft)] text-[var(--eh-danger-text)]",
          )}
        />
      </span>
    </Tooltip>
  );
}

/** Elevated 2-zone card composer supporting integrated quote/attachment strip, auto-grow textarea, inline runtime selector, dictation, and Queue/Interrupt toggle. */
export function Composer({ roomId, roomName, isMac = false, isWorking, voiceSupported }: ComposerProps) {
  const store = useWorkspaceStoreApi();
  const bridge = getDesktopBridge();
  const { pushToast } = useToast();

  const draft = useWorkspace((s) => s.drafts[roomId] ?? "");
  const replies = useWorkspace((s) => s.replyTargets[roomId] ?? EMPTY_REPLIES);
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
      const contents = await Promise.all(picked.map((p) => bridge.files.readPicked(p.path).catch(() => null)));
      await Promise.all(
        contents
          .filter((c): c is NonNullable<typeof c> => Boolean(c))
          .map((content) =>
            store
              .getState()
              .uploadAndAttach(
                roomId,
                content.bytes,
                content.name,
                classifyAttachmentKind(content.name, content.mimeType),
                content.mimeType,
              ),
          ),
      );
      return;
    }
    fileInputRef.current?.click();
  };

  const handleWebFileInput = async (files: FileList | null) => {
    if (!files) return;
    await Promise.all(
      Array.from(files).map((file) =>
        store.getState().uploadAndAttach(roomId, file, file.name, classifyAttachmentKind(file.name, file.type), file.type || undefined),
      ),
    );
  };

  const handlePaste = async (e: ClipboardEvent<HTMLDivElement>) => {
    const files = e.clipboardData?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    await Promise.all(
      Array.from(files).map((file) => {
        const name = file.name || `pasted-${Date.now()}.png`;
        return store.getState().uploadAndAttach(roomId, file, name, classifyAttachmentKind(name, file.type), file.type || "image/png");
      }),
    );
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

  const handleStopTurn = () => {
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
  };

  const hasReadyUpload = attachments.some((a) => Boolean(a.uploaded));
  const uploadingAny = attachments.some((a) => a.uploading);
  const canSubmit = (draft.trim().length > 0 || hasReadyUpload) && !sending && !uploadingAny;
  const hasTopStrip = replies.length > 0 || attachments.length > 0;
  const submitLabel = !isWorking ? "Send" : busySendMode === "interrupt" ? "Interrupt & send" : "Queue";

  return (
    <div
      onPaste={(e) => {
        handlePaste(e).catch(() => undefined);
      }}
      className="shrink-0 bg-[var(--eh-surface)] px-5 pt-2 pb-5"
    >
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

      <div className="mx-auto flex w-full max-w-[760px] flex-col rounded-[20px] border border-[var(--eh-composer-border)] bg-[var(--eh-composer-bg)] shadow-[var(--eh-shadow-composer)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--eh-composer-focus-border)] focus-within:shadow-[var(--eh-shadow-composer-focus)]">
        {/* Integrated Top Strip (only shown when reply quote or attachments are active) */}
        {hasTopStrip && (
          <div className="flex flex-col gap-2 rounded-t-[19px] border-b border-[var(--eh-border-subtle)] bg-[var(--eh-composer-strip-bg)] px-3.5 py-2">
            {replies.length > 0 && (
              <div data-testid="composer-reply-strip" className="flex flex-col gap-1.5">
                {replies.length > 1 && (
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--eh-text-muted)]">
                    <span>{replies.length} quotes</span>
                    <button
                      type="button"
                      data-testid="composer-clear-all-quotes"
                      onClick={() => store.getState().clearReplyTargets(roomId)}
                      className="text-[11px] font-medium text-[var(--eh-accent)] transition-opacity hover:opacity-80"
                    >
                      Clear all
                    </button>
                  </div>
                )}
                <div
                  data-testid="composer-reply-list"
                  className={cn("flex flex-col gap-1.5", replies.length > 3 && "max-h-[156px] overflow-y-auto pr-0.5")}
                >
                  {replies.map((reply, index) => (
                    <div
                      key={`${reply.messageId}-${index}`}
                      data-testid="composer-reply-chip"
                      className="flex items-start justify-between gap-2 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)]/70 px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2 border-l-2 border-[var(--eh-accent)] pl-2">
                        {reply.quotedExcerpt ? (
                          <Icon name="quote" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />
                        ) : (
                          <Icon name="reply" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-medium text-[var(--eh-accent)]">
                            {reply.quotedExcerpt
                              ? `Quoting ${reply.mine ? "you" : `#${reply.messageId}`}`
                              : `Replying to ${reply.mine ? "you" : `#${reply.messageId}`}`}
                          </div>
                          <div className={cn("truncate text-[12px] text-[var(--eh-text-muted)]", reply.quotedExcerpt && "italic")}>
                            {reply.quotedExcerpt ?? reply.previewText}
                          </div>
                        </div>
                      </div>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={replies.length > 1 ? `Remove quote ${index + 1}` : "Clear reply quote"}
                        icon={<Icon name="x" className="h-3.5 w-3.5" />}
                        onClick={() => store.getState().removeReplyTarget(roomId, index)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {attachments.length > 0 && (
              <div data-testid="composer-attachments-strip" className="flex flex-wrap items-center gap-2 pt-1 pr-1">
                {attachments.map((att) => (
                  <ComposerAttachmentItem
                    key={att.id}
                    attachment={att}
                    onRemove={() => store.getState().removeAttachment(roomId, att.id)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Active Recording Mode OR 2-Zone Input + Toolbar */}
        {recording ? (
          <div data-testid="dictation-recording-bar" className="flex items-center justify-between gap-3 px-4 py-3.5">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Cancel dictation"
              icon={<Icon name="x" className="h-4 w-4" />}
              onClick={cancelDictation}
            />
            <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--eh-danger)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--eh-danger)]" />
              <span>Recording</span>
              <span className="font-mono tabular-nums">
                {Math.floor(recordSecs / 60)}:{String(recordSecs % 60).padStart(2, "0")}
              </span>
            </div>
            <Button size="sm" variant="primary" iconLeft={<Icon name="check" className="h-3.5 w-3.5" />} onClick={finishDictation}>
              Transcribe
            </Button>
          </div>
        ) : (
          <>
            {/* Zone 1: Spacious auto-growing text input */}
            <Textarea
              data-testid="composer-input"
              aria-label={`Message ${roomName}`}
              placeholder={isWorking ? "Add a follow-up…" : `Message ${roomName}…`}
              rows={1}
              maxRows={8}
              value={draft}
              onChange={(e) => store.getState().setDraft(roomId, e.target.value)}
              onSubmitEnter={() => {
                store
                  .getState()
                  .sendMessage(roomId)
                  .catch(() => undefined);
              }}
              className="w-full [&_textarea]:min-h-[38px] [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-4 [&_textarea]:pt-3.5 [&_textarea]:pb-1.5 [&_textarea]:text-[14.5px] [&_textarea]:leading-[1.55] [&_textarea]:focus:ring-0 [&_textarea]:focus-visible:outline-none"
            />

            {/* Zone 2: Minimal bottom toolbar with quiet icons + circular primary action */}
            <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-2.5">
              <div className="flex min-w-0 items-center gap-0.5">
                <Tooltip content="Attach files">
                  <button
                    type="button"
                    aria-label="Attach files"
                    onClick={() => {
                      handleAttachButton().catch(() => undefined);
                    }}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--eh-text-muted)] transition-colors duration-150 hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
                  >
                    <Icon name="plus" className="h-4 w-4" aria-hidden="true" />
                  </button>
                </Tooltip>

                <Tooltip content={transcribing ? "Transcribing…" : "Voice dictation"}>
                  <button
                    type="button"
                    aria-label="Dictate"
                    disabled={transcribing}
                    onClick={() => {
                      startDictation().catch(() => undefined);
                    }}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--eh-text-muted)] transition-colors duration-150 hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)] disabled:opacity-45"
                  >
                    {transcribing ? (
                      <Icon name="loader" className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Icon name="mic" className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </Tooltip>

                <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-[var(--eh-border-subtle)]" />

                <RuntimeCapsule roomId={roomId} isMac={isMac} variant="inline" popoverSide="top" />
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <ContextIndicator roomId={roomId} />
                {isWorking && (
                  <Tooltip
                    content={
                      busySendMode === "queue"
                        ? "Queue next message behind turn (click for Interrupt)"
                        : "Interrupt current turn when sending (click for Queue)"
                    }
                  >
                    <button
                      type="button"
                      data-testid="busy-send-mode-toggle"
                      aria-label={busySendMode === "interrupt" ? "Switch busy send mode to queue" : "Switch busy send mode to interrupt"}
                      onClick={toggleBusyMode}
                      className="inline-flex h-7 items-center gap-0.5 rounded-full border border-[var(--eh-border-subtle)] bg-[var(--eh-bg)] p-0.5 transition-colors duration-150 hover:border-[var(--eh-border)]"
                    >
                      <span
                        className={cn(
                          "inline-flex h-5.5 w-6 items-center justify-center rounded-full transition-colors duration-150",
                          busySendMode === "queue"
                            ? "bg-[var(--eh-composer-bg)] text-[var(--eh-text)] shadow-[var(--eh-shadow-xs)] ring-1 ring-[var(--eh-border-subtle)]"
                            : "text-[var(--eh-text-faint)]",
                        )}
                      >
                        <Icon
                          name="list-end"
                          weight={busySendMode === "queue" ? "duotone" : "regular"}
                          className="h-3 w-3"
                          aria-hidden="true"
                        />
                      </span>
                      <span
                        className={cn(
                          "inline-flex h-5.5 w-6 items-center justify-center rounded-full transition-colors duration-150",
                          busySendMode === "interrupt" ? "bg-[var(--eh-warn-soft)] text-[var(--eh-warn)]" : "text-[var(--eh-text-faint)]",
                        )}
                      >
                        <Icon
                          name="zap"
                          weight={busySendMode === "interrupt" ? "fill" : "regular"}
                          className="h-3 w-3"
                          aria-hidden="true"
                        />
                      </span>
                    </button>
                  </Tooltip>
                )}

                {!isWorking && busySendMode === "interrupt" && (
                  <Tooltip content="Busy mode: Interrupt (click to switch to Queue)">
                    <button
                      type="button"
                      data-testid="busy-send-mode-toggle"
                      aria-label="Busy mode: Interrupt, click to switch to Queue"
                      onClick={toggleBusyMode}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--eh-warn)] transition-colors duration-150 hover:bg-[var(--eh-warn-soft)]"
                    >
                      <Icon name="zap" className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                )}

                {isWorking && (
                  <Tooltip content="Stop current turn">
                    <button
                      type="button"
                      data-testid="stop-turn-button"
                      aria-label="Stop"
                      onClick={handleStopTurn}
                      className={cn(
                        "inline-flex h-8 w-8 items-center justify-center rounded-full transition-all duration-150 active:scale-[0.96]",
                        canSubmit
                          ? "border border-[var(--eh-border)] bg-[var(--eh-surface)] text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
                          : "bg-[var(--eh-text)] text-[var(--eh-surface)] shadow-[var(--eh-shadow-xs)] hover:opacity-90",
                      )}
                    >
                      <Icon name="square" weight="fill" className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </Tooltip>
                )}

                {(!isWorking || canSubmit) && (
                  <Tooltip content={submitLabel}>
                    <button
                      type="button"
                      data-testid="send-message-button"
                      aria-label={submitLabel}
                      disabled={!canSubmit}
                      onClick={() => {
                        store
                          .getState()
                          .sendMessage(roomId)
                          .catch(() => undefined);
                      }}
                      className={cn(
                        "inline-flex h-8 w-8 items-center justify-center rounded-full transition-all duration-150",
                        canSubmit
                          ? "bg-[var(--eh-accent)] text-[var(--eh-on-accent)] shadow-[var(--eh-shadow-xs)] hover:brightness-105 active:scale-[0.96]"
                          : "cursor-not-allowed bg-[var(--eh-hover)] text-[var(--eh-text-faint)]",
                      )}
                    >
                      {sending ? (
                        <Icon name="loader" className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : isWorking && busySendMode === "interrupt" ? (
                        <Icon name="zap" weight="fill" className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Icon name="arrow-up" weight="bold" className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

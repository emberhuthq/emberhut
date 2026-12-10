import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { TaskArtifact } from "@/api/types.ts";
import { Button, Icon, IconButton, cn } from "@/design-system/index.ts";
import { inferFileMimeType } from "@/features/fileViewer/fileViewerUtils.ts";
import { usePhase3Client } from "@/features/phase3Data.ts";
import { mediaKind } from "./threadState.ts";

/** A server file as a local object URL, fetched with the session's credentials (an https or data address loads as itself). */
export function useArtifactBlob(src: string | null, name: string): string | null {
  const client = usePhase3Client();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!src) return undefined;
    if (!client || typeof client.fetchBytes !== "function" || /^(https?|data|blob):/.test(src)) {
      setUrl(src);
      return undefined;
    }
    const ctrl = new AbortController();
    let made: string | null = null;
    client
      .fetchBytes(src, ctrl.signal)
      .then((buf) => {
        if (ctrl.signal.aborted) return;
        made = URL.createObjectURL(new Blob([buf], { type: inferFileMimeType(name || src) }));
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      ctrl.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [client, name, src]);
  return url;
}

/** One picture or video, as large as its frame allows: a video plays inline with its own controls. */
function MediaView({ item, className }: { item: TaskArtifact; className: string }) {
  const video = mediaKind(item) === "video";
  const src = useArtifactBlob(item.url, item.name);
  // A video's poster is a server file too, so it loads with the session like the video itself.
  const poster = useArtifactBlob(video ? (item.thumb ?? null) : null, `${item.name}.png`);
  if (video) {
    return (
      <video
        key={item.id}
        data-testid="media-video"
        controls
        playsInline
        preload="metadata"
        src={src ?? undefined}
        poster={poster ?? undefined}
        aria-label={item.caption || item.name}
        className={className}
      />
    );
  }
  return src ? (
    <img data-testid="media-image" src={src} alt={item.caption || item.name} className={className} />
  ) : (
    <Icon name="image-plus" className="h-6 w-6 text-[var(--eh-text-faint)]" aria-hidden="true" />
  );
}

/** A filmstrip thumbnail: the picture (or a video's poster) with a play badge on videos. */
function Thumb({ item, active, onSelect }: { item: TaskArtifact; active: boolean; onSelect: () => void }) {
  const video = mediaKind(item) === "video";
  const src = useArtifactBlob(video ? (item.thumb ?? null) : (item.thumb ?? item.url), item.name);
  return (
    <button
      type="button"
      data-testid={`media-thumb-${item.id}`}
      aria-label={`Show ${item.caption || item.name}`}
      aria-pressed={active}
      onClick={onSelect}
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-[var(--eh-radius-md)] border bg-[var(--eh-inset-bg)]",
        active ? "border-[var(--eh-focal)] ring-2 ring-[var(--eh-focal)]" : "border-[var(--eh-border)] hover:border-[var(--eh-outline)]",
      )}
      style={{ width: 112, height: 70 }}
    >
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : null}
      {video ? (
        <span
          data-testid="media-play-badge"
          className="absolute inset-0 m-auto inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white"
        >
          <Icon name="play" className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : null}
    </button>
  );
}

/** Every picture and video fullscreen: ← and → step through them, Esc closes. */
function Lightbox({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: readonly TaskArtifact[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const item = items[index]!;
  const step = (by: number) => onIndex((index + by + items.length) % items.length);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${item.caption || item.name}, ${index + 1} of ${items.length}`}
      data-testid="media-lightbox"
      className="eh-no-drag fixed inset-0 z-50 flex flex-col bg-black/90 text-white"
    >
      <div className="flex shrink-0 items-center gap-3 px-5 py-3">
        <span className="min-w-0 flex-1 truncate text-list font-medium">{item.caption || item.name}</span>
        <span className="text-caption tabular-nums opacity-70">
          {index + 1} / {items.length}
        </span>
        <IconButton size="sm" variant="ghost" aria-label="Close" icon={<Icon name="x" className="h-4 w-4" />} onClick={onClose} />
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-8">
        <MediaView key={item.id} item={item} className="max-h-full max-w-full object-contain" />
        {items.length > 1 && (
          <>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Previous"
              icon={<Icon name="chevron-left" className="h-5 w-5" />}
              onClick={() => step(-1)}
              className="absolute left-4"
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Next"
              icon={<Icon name="chevron-right" className="h-5 w-5" />}
              onClick={() => step(1)}
              className="absolute right-4"
            />
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The task's pictures and videos as a gallery: one featured on a bounded stage (a video plays inline), a filmstrip to switch,
 * and a fullscreen lightbox to step through them all.
 */
export function MediaGallery({
  items,
  logCount = 0,
  onOpen,
}: {
  items: readonly TaskArtifact[];
  /** Run logs kept in Activity & logs, named beside the count so nothing looks missing. */
  logCount?: number;
  onOpen: (item: TaskArtifact) => void;
}) {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const at = Math.min(index, items.length - 1);
  const item = items[at]!;
  const videos = items.filter((a) => mediaKind(a) === "video").length;
  const count = [
    items.length - videos ? `${items.length - videos} ${items.length - videos === 1 ? "image" : "images"}` : "",
    videos ? `${videos} ${videos === 1 ? "video" : "videos"}` : "",
    logCount ? `${logCount} ${logCount === 1 ? "log" : "logs"} in Activity` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section data-testid="task-media-gallery" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 text-caption">
        <span className="font-semibold text-[var(--eh-text-secondary)]">Media</span>
        <span className="ml-auto text-[var(--eh-text-faint)]">{count}</span>
      </div>
      <div className="overflow-hidden rounded-[var(--eh-radius-card)] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)]">
        <div className="flex items-center gap-2.5 px-3.5 py-2">
          <Icon
            name={mediaKind(item) === "video" ? "play" : "image-plus"}
            className="h-4 w-4 shrink-0 text-[var(--eh-text-muted)]"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div data-testid="media-active-name" className="truncate text-list font-semibold text-[var(--eh-text)]">
              {item.caption || item.name}
            </div>
            {item.caption && <div className="truncate text-caption text-[var(--eh-text-muted)]">{item.name}</div>}
          </div>
          <span data-testid="media-counter" className="shrink-0 text-caption tabular-nums text-[var(--eh-text-faint)]">
            {at + 1} / {items.length}
          </span>
          <Button
            size="sm"
            variant="ghost"
            iconLeft={<Icon name="external-link" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => onOpen(item)}
          >
            Open
          </Button>
          <Button
            size="sm"
            variant="secondary"
            iconLeft={<Icon name="maximize" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => setExpanded(true)}
          >
            Expand
          </Button>
        </div>
        <div
          data-testid="media-stage"
          className="flex items-center justify-center border-t border-[var(--eh-border-subtle)] bg-[var(--eh-inset-bg)]"
          style={{ height: 340 }}
        >
          <MediaView key={item.id} item={item} className="h-full w-full object-contain" />
        </div>
      </div>
      {items.length > 1 && (
        <div data-testid="media-filmstrip" className="flex gap-2 overflow-x-auto pb-1">
          {items.map((a, i) => (
            <Thumb key={a.id} item={a} active={i === at} onSelect={() => setIndex(i)} />
          ))}
        </div>
      )}
      {expanded && <Lightbox items={items} index={at} onIndex={setIndex} onClose={() => setExpanded(false)} />}
    </section>
  );
}

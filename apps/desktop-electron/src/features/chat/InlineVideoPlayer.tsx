import { Maximize2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChatFile } from "@/api/types.ts";
import { IconButton, cn } from "@/design-system/index.ts";
import { inferFileMimeType } from "@/features/fileViewer/fileViewerUtils.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const activeVideoRegistry = new Set<HTMLVideoElement>();

function pauseOtherInlineVideos(current: HTMLVideoElement | null): void {
  for (const el of activeVideoRegistry) {
    if (el !== current && !el.paused) {
      el.pause();
    }
  }
}

/** Computes fitted dimensions preserving aspect ratio inside `maxBox` (defaults to 16:9 when natural size is unknown). */
export function fitVideoDimensions(
  natural: readonly [number, number] | null | undefined,
  maxBox: readonly [number, number],
): [number, number] {
  const valid = natural && natural[0] > 0 && natural[1] > 0 ? natural : null;
  const [width, height] = valid ?? [16, 9];
  const rawScale = Math.min(maxBox[0] / width, maxBox[1] / height);
  const scale = valid ? Math.min(rawScale, 1) : rawScale;
  return [width * scale, height * scale];
}

/** Formats playback seconds as `m:ss` or `h:mm:ss`. */
export function formatVideoClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

/** Formats elapsed and total video duration (`0:12 / 1:03` or `0:12`). */
export function formatVideoClockLine(position: number, duration: number | null | undefined): string {
  if (typeof duration === "number" && Number.isFinite(duration) && duration > 0) {
    return `${formatVideoClock(position)} / ${formatVideoClock(duration)}`;
  }
  return formatVideoClock(position);
}

/** Computes normalized `0..1` playback progress ratio. */
export function videoProgressShare(position: number, duration: number | null | undefined): number {
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(1, position / duration));
}

export interface InlineVideoPlayerProps {
  file: ChatFile;
  onExpand: (file: ChatFile) => void;
  className?: string;
}

/** Inline chat video attachment player with play/pause, mute, scrub slider, single-active coordination, and FileViewer expansion. */
export function InlineVideoPlayer({ file, onExpand, className }: InlineVideoPlayerProps) {
  const store = useWorkspaceStoreApi();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [srcUrl, setSrcUrl] = useState<string | null>(() => {
    if (file.url.startsWith("data:") || file.url.startsWith("blob:") || /^https?:\/\//i.test(file.url)) {
      return file.url;
    }
    return null;
  });
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const direct =
      file.url.startsWith("data:") || file.url.startsWith("blob:") || (/^https?:\/\//i.test(file.url) && !file.url.includes("/uploads/"));
    if (direct) {
      setSrcUrl(file.url);
      setLoadFailed(false);
      return undefined;
    }

    const client = store.getState().getClient();
    if (!client || !file.url || file.url.startsWith("preview://")) {
      setSrcUrl(file.url.startsWith("preview://") ? null : file.url);
      return undefined;
    }

    const controller = new AbortController();
    let createdBlobUrl: string | null = null;
    client
      .fetchBytes(file.url, controller.signal)
      .then((buf) => {
        if (controller.signal.aborted) return;
        const mime = inferFileMimeType(file.name || file.url);
        createdBlobUrl = URL.createObjectURL(new Blob([buf], { type: mime }));
        setSrcUrl(createdBlobUrl);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });

    return () => {
      controller.abort();
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [file.name, file.url, store]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return undefined;
    activeVideoRegistry.add(videoEl);
    return () => {
      activeVideoRegistry.delete(videoEl);
    };
  }, [srcUrl]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && !entry.isIntersecting && videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      pauseOtherInlineVideos(el);
      Promise.resolve(el.play()).catch(() => undefined);
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = videoRef.current;
    const next = !muted;
    setMuted(next);
    if (el) el.muted = next;
  };

  const handleSeek = (nextRatio: number) => {
    const el = videoRef.current;
    if (!el || !duration || duration <= 0) return;
    const clamped = Math.max(0, Math.min(1, nextRatio));
    const target = duration * clamped;
    el.currentTime = target;
    setPosition(target);
  };

  const progressPct = Math.round(videoProgressShare(position, duration) * 100);

  return (
    <div
      ref={containerRef}
      data-testid="inline-video-player"
      className={cn(
        "relative w-full max-w-[420px] overflow-hidden rounded-[12px] border border-[var(--eh-border)] bg-black/90 text-white shadow-[var(--eh-shadow-sm)]",
        className,
      )}
    >
      {srcUrl && !loadFailed ? (
        <video
          ref={videoRef}
          src={srcUrl}
          muted={muted}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onPlay={() => {
            pauseOtherInlineVideos(videoRef.current);
            setPlaying(true);
          }}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => {
            setPosition(e.currentTarget.currentTime);
          }}
          className="block max-h-[300px] w-full cursor-pointer object-contain"
        />
      ) : (
        <div className="flex h-[180px] w-[320px] max-w-full flex-col items-center justify-center gap-2 px-4 text-center">
          <span className="max-w-full truncate text-[12.5px] font-medium text-white/90">{file.name}</span>
          <span className="text-[11.5px] text-white/65">{loadFailed ? "Inline preview unavailable." : "Video attachment preview"}</span>
        </div>
      )}

      {/* Overlay Controls Bar */}
      <div className="flex items-center gap-2 bg-black/70 px-2.5 py-1.5 text-[11.5px] text-white">
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={playing ? "Pause video" : "Play video"}
          tooltip={playing ? "Pause" : "Play"}
          className="text-white hover:bg-white/15"
          icon={playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          onClick={togglePlay}
        />
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-white/90">{formatVideoClockLine(position, duration)}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={progressPct}
          aria-label="Playback position"
          onChange={(e) => handleSeek(Number(e.target.value) / 100)}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-white"
        />
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={muted ? "Unmute video" : "Mute video"}
          tooltip={muted ? "Unmute" : "Mute"}
          className="text-white hover:bg-white/15"
          icon={muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          onClick={toggleMute}
        />
        <IconButton
          size="sm"
          variant="ghost"
          aria-label="Expand video in viewer"
          tooltip="Expand"
          className="text-white hover:bg-white/15"
          icon={<Maximize2 className="h-3.5 w-3.5" />}
          onClick={() => onExpand(file)}
        />
      </div>
    </div>
  );
}

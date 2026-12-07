import { useEffect, useState } from "react";
import type { RoomNotificationIcon } from "@/api/types.ts";
import { ROOM_BADGE_DEFAULT_COLOR, cn } from "@/design-system/index.ts";
import { badgeContrastColor } from "@/state/roomNotifications.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { RoomGeometryMark } from "./RoomGeometryMark.tsx";
import { defaultRoomGeometry, parseRoomGeometryShape } from "./roomGeometries.ts";
import { getCachedRoomIconImageDataUrl, resolveRoomNotificationIconDataUrl } from "./roomIconRenderer.ts";

/** 16px sidebar/rail, 20px header, 24px card, 32px, 40px preview. */
export type RoomIconBadgeSize = "xs" | "title" | "sm" | "md" | "lg";

export interface RoomIconBadgeProps {
  icon?: RoomNotificationIcon | null;
  roomName: string;
  /** Stable key for the room's default geometry (its id); falls back to the room name. */
  roomKey?: string;
  size?: RoomIconBadgeSize;
  previewDataUrl?: string | null;
  className?: string;
}

const SIZE_PX: Record<RoomIconBadgeSize, number> = { xs: 16, title: 20, sm: 24, md: 32, lg: 40 };

const SIZE_CLASSES: Record<RoomIconBadgeSize, string> = {
  xs: "h-4 w-4 text-micro",
  title: "h-5 w-5 text-micro",
  sm: "h-6 w-6 text-caption",
  md: "h-8 w-8 text-body",
  lg: "h-10 w-10 text-section-title",
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * A room's icon: its geometric emblem (chosen, or the quiet deterministic default when none is set), a glyph badge, or
 * a cached room image. Geometry draws bare in the theme ink, or in its chosen quiet tint.
 */
export function RoomIconBadge({ icon, roomName, roomKey, size = "sm", previewDataUrl, className }: RoomIconBadgeProps) {
  const store = useWorkspaceStoreApi();
  const client = store.getState().getClient();
  const baseUrl = client?.getBaseUrl() ?? "preview";
  const imagePath = icon?.kind === "image" ? icon.path : null;

  const [fetchedUrl, setFetchedUrl] = useState<string | null>(() => {
    if (!imagePath) return null;
    return getCachedRoomIconImageDataUrl(imagePath, baseUrl);
  });

  useEffect(() => {
    if (!imagePath || previewDataUrl) {
      return undefined;
    }
    const cached = getCachedRoomIconImageDataUrl(imagePath, baseUrl);
    if (cached) {
      setFetchedUrl(cached);
      return undefined;
    }
    const controller = new AbortController();
    resolveRoomNotificationIconDataUrl({ kind: "image", path: imagePath }, client, controller.signal)
      .then((url) => {
        if (!controller.signal.aborted) {
          setFetchedUrl(url);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetchedUrl(null);
        }
      });
    return () => {
      controller.abort();
    };
  }, [baseUrl, client, imagePath, previewDataUrl]);

  const sizeCls = SIZE_CLASSES[size];

  if (icon?.kind === "badge") {
    const cleanColor = HEX_COLOR.test(icon.color.trim()) ? icon.color.trim().toUpperCase() : ROOM_BADGE_DEFAULT_COLOR;
    const glyph = icon.glyph.trim() || roomName.trim().slice(0, 1).toUpperCase() || "•";
    return (
      <span
        data-testid="room-icon-badge"
        aria-hidden="true"
        style={{ backgroundColor: cleanColor, color: badgeContrastColor(cleanColor) }}
        className={cn(
          "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none ring-1 ring-black/10",
          sizeCls,
          className,
        )}
      >
        {glyph}
      </span>
    );
  }

  if (icon?.kind === "image") {
    const resolvedSrc = previewDataUrl ?? fetchedUrl;
    if (resolvedSrc) {
      return (
        <img
          data-testid="room-icon-image"
          src={resolvedSrc}
          alt={`${roomName} icon`}
          className={cn("shrink-0 rounded-full border border-[var(--eh-border-subtle)] object-cover", sizeCls, className)}
        />
      );
    }
    const initial = roomName.trim().slice(0, 1).toUpperCase() || "R";
    return (
      <span
        data-testid="room-icon-image-fallback"
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 select-none items-center justify-center rounded-full border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] font-semibold text-[var(--eh-text)]",
          sizeCls,
          className,
        )}
      >
        {initial}
      </span>
    );
  }

  const fallbackShape = defaultRoomGeometry(roomKey ?? roomName);
  if (icon?.kind === "geometry") {
    const shape = parseRoomGeometryShape(icon.shape) ?? fallbackShape;
    const tint = icon.color && HEX_COLOR.test(icon.color.trim()) ? icon.color.trim().toUpperCase() : null;
    return (
      <span
        data-testid="room-icon-geometry"
        data-shape={shape}
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 select-none items-center justify-center",
          !tint && "text-[var(--eh-text-secondary)]",
          sizeCls,
          className,
        )}
      >
        <RoomGeometryMark shape={shape} size={SIZE_PX[size]} color={tint} />
      </span>
    );
  }

  return (
    <span
      data-testid="room-icon-default"
      data-shape={fallbackShape}
      aria-hidden="true"
      className={cn("inline-flex shrink-0 select-none items-center justify-center text-[var(--eh-text-tertiary)]", sizeCls, className)}
    >
      <RoomGeometryMark shape={fallbackShape} size={SIZE_PX[size]} />
    </span>
  );
}

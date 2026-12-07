import { useEffect, useState } from "react";
import type { RoomNotificationIcon } from "@/api/types.ts";
import { ROOM_BADGE_DEFAULT_COLOR, cn, Icon } from "@/design-system/index.ts";
import { badgeContrastColor } from "@/state/roomNotifications.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { getCachedRoomIconImageDataUrl, resolveRoomNotificationIconDataUrl } from "./roomIconRenderer.ts";

export type RoomIconBadgeSize = "xs" | "sm" | "md" | "lg";

export interface RoomIconBadgeProps {
  icon?: RoomNotificationIcon | null;
  roomName: string;
  size?: RoomIconBadgeSize;
  previewDataUrl?: string | null;
  className?: string;
}

const SIZE_CLASSES: Record<RoomIconBadgeSize, string> = {
  xs: "h-4 w-4 text-micro",
  sm: "h-6 w-6 text-caption",
  md: "h-8 w-8 text-body",
  lg: "h-10 w-10 text-section-title",
};

const DEFAULT_ICON_SIZES: Record<RoomIconBadgeSize, string> = {
  xs: "h-2.5 w-2.5",
  sm: "h-3.5 w-3.5",
  md: "h-4 w-4",
  lg: "h-5 w-5",
};

/** Circular room icon badge displaying a custom glyph/color badge, cached room image, or subtle default monogram. */
export function RoomIconBadge({ icon, roomName, size = "sm", previewDataUrl, className }: RoomIconBadgeProps) {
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
    const cleanColor = /^#[0-9a-fA-F]{6}$/.test(icon.color.trim()) ? icon.color.trim().toUpperCase() : ROOM_BADGE_DEFAULT_COLOR;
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

  const initial = roomName.trim().slice(0, 1).toUpperCase();
  return (
    <span
      data-testid="room-icon-default"
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full bg-[var(--eh-accent-soft)] font-semibold text-[var(--eh-accent)]",
        sizeCls,
        className,
      )}
    >
      {initial ? initial : <Icon name="bell" className={DEFAULT_ICON_SIZES[size]} />}
    </span>
  );
}

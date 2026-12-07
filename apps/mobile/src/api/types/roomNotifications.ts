import type { Instant } from "./common";

/** Known notification delivery modes (`all`, `important`, `muted`). Open enum: unknown future values still parse. */
export type KnownNotificationMode = "all" | "important" | "muted";
export type NotificationMode = KnownNotificationMode | (string & {});

/** Known notification urgency levels (`passive`, `normal`, `time_sensitive`). */
export type KnownNotificationPriority = "passive" | "normal" | "time_sensitive";
export type NotificationPriority = KnownNotificationPriority | (string & {});

/** Known notification sound presets (`default`, `silent`, `chime`, `ember`, `pulse`, `glass`, `knock`). */
export type KnownNotificationSound = "default" | "silent" | "chime" | "ember" | "pulse" | "glass" | "knock";
export type NotificationSound = KnownNotificationSound | (string & {});

/** Known lock-screen / banner preview policies (`full`, `room_only`, `hidden`). */
export type KnownNotificationPreview = "full" | "room_only" | "hidden";
export type NotificationPreview = KnownNotificationPreview | (string & {});

/**
 * Custom room notification icon: a coloured glyph badge, a safe relative image path, or a geometric emblem (a canonical
 * shape key with an optional `#RRGGBB` tint; no colour draws in the theme's monochrome ink).
 */
export type RoomNotificationIcon =
  | { kind: "badge"; glyph: string; color: string }
  | { kind: "image"; path: string }
  | { kind: "geometry"; shape: string; color?: string | null };

/** Per-room notification preferences (`RoomRow.notifications`, `State.roomNotifications`, `RoomNotificationPage.notifications`). */
export interface RoomNotificationPrefs {
  mode: NotificationMode;
  mutedUntil?: number | null;
  priority: NotificationPriority;
  sound: NotificationSound;
  preview: NotificationPreview;
  customTitle?: string | null;
  icon?: RoomNotificationIcon | null;
}

/**
 * `PATCH /api/rooms/{id}/notifications`: partial update.
 * Omitted fields stay unchanged; `null` on nullable fields (`mutedUntil`, `customTitle`, `icon`) clears them.
 */
export interface RoomNotificationPatch {
  mode?: NotificationMode;
  mutedUntil?: number | null;
  priority?: NotificationPriority;
  sound?: NotificationSound;
  preview?: NotificationPreview;
  customTitle?: string | null;
  icon?: RoomNotificationIcon | null;
}

/** `GET /api/rooms/{id}/notifications` and `PATCH /api/rooms/{id}/notifications` reply. */
export interface RoomNotificationPage {
  room: number;
  notifications: RoomNotificationPrefs;
  effectiveMode: NotificationMode;
  updatedAt?: Instant | null;
}

/** Live SSE payload emitted on `event: room_notifications` when any room's notification preferences change. */
export interface RoomNotificationsEvent {
  room: number;
  notifications: RoomNotificationPrefs;
  effectiveMode: NotificationMode;
  updatedAt: Instant;
}

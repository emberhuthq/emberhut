import type { Instant } from "./common.ts";

export type KnownNotificationMode = "all" | "important" | "muted";
export type NotificationMode = KnownNotificationMode | (string & {});

export type KnownNotificationPriority = "passive" | "normal" | "time_sensitive";
export type NotificationPriority = KnownNotificationPriority | (string & {});

export type KnownNotificationSound = "default" | "silent" | "chime" | "ember" | "pulse" | "glass" | "knock";
export type NotificationSound = KnownNotificationSound | (string & {});

export type KnownNotificationPreview = "full" | "room_only" | "hidden";
export type NotificationPreview = KnownNotificationPreview | (string & {});

export interface RoomNotificationIconBadge {
  kind: "badge";
  glyph: string;
  color: string;
}

export interface RoomNotificationIconImage {
  kind: "image";
  path: string;
}

export type RoomNotificationIcon = RoomNotificationIconBadge | RoomNotificationIconImage;

export interface RoomNotificationPrefs {
  mode: NotificationMode;
  mutedUntil?: number | null;
  priority: NotificationPriority;
  sound: NotificationSound;
  preview: NotificationPreview;
  customTitle?: string | null;
  icon?: RoomNotificationIcon | null;
}

export interface RoomNotificationPatch {
  mode?: NotificationMode;
  mutedUntil?: number | null;
  priority?: NotificationPriority;
  sound?: NotificationSound;
  preview?: NotificationPreview;
  customTitle?: string | null;
  icon?: RoomNotificationIcon | null;
}

export interface RoomNotificationPage {
  room: number;
  notifications: RoomNotificationPrefs;
  effectiveMode: NotificationMode;
  updatedAt?: Instant | null;
}

export interface RoomNotificationsEvent {
  room: number;
  notifications: RoomNotificationPrefs;
  effectiveMode: NotificationMode;
  updatedAt: Instant;
}

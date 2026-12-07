import type { EmberhutApiClient } from "@/api/client.ts";
import type { NotificationSound, RoomNotificationIcon } from "@/api/types.ts";
import { ROOM_GEOMETRY_NOTIFICATION_INK, ROOM_GEOMETRY_NOTIFICATION_PLATE } from "@/design-system/index.ts";
import { badgeContrastColor, validateImagePath } from "@/state/roomNotifications.ts";
import { FILL, ROOM_GEOMETRIES, ROOM_GEOMETRY_SOFT_OPACITY, SOFT, parseRoomGeometryShape } from "./roomGeometries.ts";

const MAX_CACHE_ENTRIES = 64;

const badgeDataUrlCache = new Map<string, string>();
const geometryDataUrlCache = new Map<string, string>();
const imageDataUrlCache = new Map<string, string>();

function setBounded(map: Map<string, string>, key: string, value: string): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function imageCacheKey(imagePath: string, serverBaseUrl?: string | null): string {
  const base = (serverBaseUrl ?? "preview").trim().replace(/\/+$/, "");
  return `${base}::${imagePath.trim()}`;
}

export function primeRoomIconImageCache(imagePath: string, serverBaseUrl: string | null | undefined, dataUrl: string): void {
  if (!dataUrl.startsWith("data:image/")) return;
  setBounded(imageDataUrlCache, imageCacheKey(imagePath, serverBaseUrl), dataUrl);
}

export function getCachedRoomIconImageDataUrl(imagePath: string, serverBaseUrl?: string | null): string | null {
  return imageDataUrlCache.get(imageCacheKey(imagePath, serverBaseUrl)) ?? null;
}

export function clearRoomIconCaches(): void {
  badgeDataUrlCache.clear();
  geometryDataUrlCache.clear();
  imageDataUrlCache.clear();
}

/** Renders a circular PNG badge icon (`glyph` + `#RRGGBB` accent color) via canvas for Electron `nativeImage`. */
export function renderBadgeIconDataUrl(glyph: string, color: string, size = 128): string | null {
  const cleanGlyph = glyph.trim();
  const cleanColor = color.trim().toUpperCase();
  if (!cleanGlyph || !/^#[0-9A-F]{6}$/.test(cleanColor)) return null;

  const key = `${size}:${cleanColor}:${cleanGlyph}`;
  const cached = badgeDataUrlCache.get(key);
  if (cached) return cached;

  if (typeof document === "undefined" || (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent))) {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const half = size / 2;
    const radius = half - 2;
    ctx.clearRect(0, 0, size, size);

    ctx.beginPath();
    ctx.arc(half, half, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = cleanColor;
    ctx.fill();

    // Subtle inner highlight border for crisp edge on both light and dark OS notification cards.
    ctx.beginPath();
    ctx.arc(half, half, radius - 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = Math.max(1.5, size * 0.02);
    ctx.stroke();

    ctx.fillStyle = badgeContrastColor(cleanColor);
    const fontSize = cleanGlyph.length > 2 ? Math.round(size * 0.34) : Math.round(size * 0.5);
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(cleanGlyph, half, half + size * 0.03);

    const dataUrl = canvas.toDataURL("image/png");
    if (!dataUrl.startsWith("data:image/png;base64,")) return null;
    setBounded(badgeDataUrlCache, key, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/**
 * Renders a room geometry emblem as a PNG for Electron `nativeImage`: the mark on a soft round plate, in dark ink when
 * monochrome or in its tint (over a faint wash of the same hue) when a colour is set.
 */
export function renderGeometryIconDataUrl(shapeKey: string, color?: string | null, size = 128): string | null {
  const shape = parseRoomGeometryShape(shapeKey);
  if (!shape) return null;
  const tint = color && /^#[0-9A-F]{6}$/i.test(color.trim()) ? color.trim().toUpperCase() : null;
  const key = `${size}:${shape}:${tint ?? "mono"}`;
  const cached = geometryDataUrlCache.get(key);
  if (cached) return cached;

  if (typeof document === "undefined" || (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent))) {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const half = size / 2;
    const ink = tint ?? ROOM_GEOMETRY_NOTIFICATION_INK;
    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.fillStyle = ROOM_GEOMETRY_NOTIFICATION_PLATE;
    ctx.fill();
    if (tint) {
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = tint;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // The 24-unit grid fills ~62% of the plate, centred.
    const scale = (size * 0.62) / 24;
    ctx.save();
    ctx.translate(size * 0.19, size * 0.19);
    ctx.scale(scale, scale);
    ctx.lineWidth = 1.85;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    for (const [d, paint] of ROOM_GEOMETRIES[shape]) {
      ctx.globalAlpha = paint === SOFT ? ROOM_GEOMETRY_SOFT_OPACITY : 1;
      if (paint === FILL) ctx.fill(new Path2D(d));
      else ctx.stroke(new Path2D(d));
    }
    ctx.restore();

    const dataUrl = canvas.toDataURL("image/png");
    if (!dataUrl.startsWith("data:image/png;base64,")) return null;
    setBounded(geometryDataUrlCache, key, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function detectSupportedImageMime(bytes: Uint8Array, pathHint: string): "image/png" | "image/jpeg" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const lower = pathHint.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return null;
}

async function circularPngFromBuffer(bytes: ArrayBuffer, mimeHint: string, size = 128): Promise<string | null> {
  if (
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof Image === "undefined" ||
    (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent))
  ) {
    return null;
  }
  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mimeHint }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = blobUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const half = size / 2;
    ctx.beginPath();
    ctx.arc(half, half, half - 1, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const minDim = Math.min(img.naturalWidth || size, img.naturalHeight || size);
    const sx = ((img.naturalWidth || size) - minDim) / 2;
    const sy = ((img.naturalHeight || size) - minDim) / 2;
    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);

    const out = canvas.toDataURL("image/png");
    return out.startsWith("data:image/png;base64,") ? out : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/** Resolves a `RoomNotificationIcon` to a PNG/JPEG data URL suitable for Electron notifications and UI avatars. */
export async function resolveRoomNotificationIconDataUrl(
  icon: RoomNotificationIcon | null | undefined,
  client?: EmberhutApiClient | null,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!icon) return null;
  if (icon.kind === "badge") {
    return renderBadgeIconDataUrl(icon.glyph, icon.color);
  }
  if (icon.kind === "geometry") {
    return renderGeometryIconDataUrl(icon.shape, icon.color);
  }

  const valid = validateImagePath(icon.path);
  if (!valid.ok) return null;

  const baseUrl = client?.getBaseUrl() ?? "preview";
  const cached = getCachedRoomIconImageDataUrl(valid.value, baseUrl);
  if (cached) return cached;
  if (!client) return null;

  try {
    const fetchPath = `/uploads/${valid.value}`;
    const buf = await client.fetchBytes(fetchPath, signal);
    const u8 = new Uint8Array(buf);
    const mime = detectSupportedImageMime(u8, valid.value);
    const dataUrl = (await circularPngFromBuffer(buf, mime ?? "image/png")) ?? (mime ? `data:${mime};base64,${bytesToBase64(u8)}` : null);
    if (!dataUrl) return null;
    primeRoomIconImageCache(valid.value, baseUrl, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

interface ToneNote {
  freq: number;
  delay: number;
  duration: number;
  type: OscillatorType;
}

const SOUND_PROFILES: Record<string, readonly ToneNote[]> = {
  default: [{ freq: 587.33, delay: 0, duration: 0.14, type: "sine" }],
  chime: [
    { freq: 659.25, delay: 0, duration: 0.16, type: "sine" },
    { freq: 880, delay: 0.08, duration: 0.22, type: "sine" },
  ],
  ember: [
    { freq: 440, delay: 0, duration: 0.14, type: "triangle" },
    { freq: 554.37, delay: 0.07, duration: 0.2, type: "sine" },
  ],
  pulse: [
    { freq: 523.25, delay: 0, duration: 0.08, type: "sine" },
    { freq: 523.25, delay: 0.12, duration: 0.12, type: "sine" },
  ],
  glass: [{ freq: 1046.5, delay: 0, duration: 0.24, type: "sine" }],
  knock: [
    { freq: 220, delay: 0, duration: 0.07, type: "triangle" },
    { freq: 180, delay: 0.09, duration: 0.08, type: "triangle" },
  ],
};

/** Plays a brief WebAudio tone preview for the selected sound preset; returns false when silent or unsupported. */
export function playNotificationSoundPreview(sound: NotificationSound): boolean {
  if (sound === "silent" || typeof window === "undefined") return false;
  const Win = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = Win.AudioContext ?? Win.webkitAudioContext;
  if (typeof Ctor !== "function") return false;

  try {
    const ctx = new Ctor();
    const notes = SOUND_PROFILES[sound] ?? SOUND_PROFILES.default!;
    const startAt = ctx.currentTime;
    let maxEnd = 0;

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, startAt + note.delay);
      gain.gain.setValueAtTime(0.001, startAt + note.delay);
      gain.gain.exponentialRampToValueAtTime(0.08, startAt + note.delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + note.delay + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt + note.delay);
      osc.stop(startAt + note.delay + note.duration + 0.02);
      maxEnd = Math.max(maxEnd, note.delay + note.duration + 0.05);
    }

    setTimeout(
      () => {
        ctx.close().catch(() => undefined);
      },
      Math.ceil(maxEnd * 1000) + 100,
    );
    return true;
  } catch {
    return false;
  }
}

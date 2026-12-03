import { nativeImage, type NativeImage, type NotificationConstructorOptions } from "electron";
import { deflateSync } from "node:zlib";
import type { NotificationPayload } from "../src/shared/ipc.ts";

export interface NativeImageFactory {
  createFromDataURL(dataUrl: string): NativeImage;
  createFromBuffer(buffer: Buffer): NativeImage;
}

const MAX_DATA_URL_LENGTH = 512_000;
const MAX_ICON_CACHE = 48;

const iconCache = new Map<string, NativeImage>();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(4 + 4 + data.length + 4);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);
  return chunk;
}

function parseHexColor(hexColor: string): [number, number, number] {
  const match = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hexColor.trim());
  if (!match) return [224, 80, 30];
  return [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)];
}

/** Validates that a renderer-supplied notification image is a bounded PNG or JPEG base64 data URL. */
export function isValidNotificationDataUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_DATA_URL_LENGTH) {
    return false;
  }
  const match = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(raw);
  return Boolean(match && match[1] && match[1].length >= 8);
}

/** Encodes an anti-aliased circular RGBA PNG badge buffer for a `#RRGGBB` hex accent colour. */
export function renderBadgePngBuffer(hexColor: string, size = 64): Buffer {
  const dim = Math.max(16, Math.min(256, Math.floor(size)));
  const [r, g, b] = parseHexColor(hexColor);
  const stride = 1 + dim * 4;
  const raw = Buffer.alloc(stride * dim);
  const center = (dim - 1) / 2;
  const radius = dim * 0.45;
  const innerRing = radius - Math.max(1.5, dim * 0.045);

  for (let y = 0; y < dim; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < dim; x += 1) {
      const dx = x - center;
      const dy = y - center;
      const dist = Math.hypot(dx, dy);
      const offset = rowStart + 1 + x * 4;
      if (dist > radius + 0.75) {
        continue;
      }
      const alphaFactor = dist <= radius - 0.75 ? 1 : Math.max(0, Math.min(1, radius + 0.75 - dist));
      const subtleRing = dist >= innerRing ? 1.12 : 1;
      const shade = 1 + (dy < 0 ? 0.06 : -0.04);
      const factor = subtleRing * shade;
      raw[offset] = Math.min(255, Math.max(0, Math.round(r * factor)));
      raw[offset + 1] = Math.min(255, Math.max(0, Math.round(g * factor)));
      raw[offset + 2] = Math.min(255, Math.max(0, Math.round(b * factor)));
      raw[offset + 3] = Math.round(255 * alphaFactor);
    }
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(dim, 0);
  ihdr.writeUInt32BE(dim, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(raw);
  return Buffer.concat([signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

function rememberCachedImage(key: string, image: NativeImage): NativeImage {
  if (iconCache.has(key)) {
    iconCache.delete(key);
  } else if (iconCache.size >= MAX_ICON_CACHE) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
  iconCache.set(key, image);
  return image;
}

export function clearNotificationIconCache(): void {
  iconCache.clear();
}

/** Resolves an Electron `NativeImage` icon from validated data URL or badge metadata, using a bounded cache. */
export function resolveNotificationNativeImage(
  payload: Partial<NotificationPayload>,
  imageFactory: NativeImageFactory = nativeImage,
): NativeImage | undefined {
  if (isValidNotificationDataUrl(payload.iconDataUrl)) {
    const cacheKey = `url:${payload.iconDataUrl}`;
    const hit = iconCache.get(cacheKey);
    if (hit) return hit;
    try {
      const img = imageFactory.createFromDataURL(payload.iconDataUrl);
      if (!img.isEmpty()) {
        return rememberCachedImage(cacheKey, img);
      }
    } catch {
      // Fall through to badge fallback if data URL decoding fails
    }
  }

  if (payload.icon?.kind === "badge" && /^#[0-9a-fA-F]{6}$/.test(payload.icon.color.trim())) {
    const color = payload.icon.color.trim().toUpperCase();
    const cacheKey = `badge:${color}`;
    const hit = iconCache.get(cacheKey);
    if (hit) return hit;
    try {
      const png = renderBadgePngBuffer(color, 64);
      const img = imageFactory.createFromBuffer(png);
      if (!img.isEmpty()) {
        return rememberCachedImage(cacheKey, img);
      }
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/** Builds validated `NotificationConstructorOptions` for Electron's native `Notification`. */
export function buildElectronNotificationOptions(
  payload: Partial<NotificationPayload>,
  imageFactory: NativeImageFactory = nativeImage,
): NotificationConstructorOptions {
  const title = typeof payload.title === "string" ? payload.title.trim().slice(0, 120) : "";
  const body = typeof payload.body === "string" ? payload.body.slice(0, 280) : undefined;
  const icon = resolveNotificationNativeImage(payload, imageFactory);
  const urgency = payload.urgency === "low" || payload.urgency === "normal" || payload.urgency === "critical" ? payload.urgency : undefined;

  return {
    title,
    ...(body !== undefined ? { body } : {}),
    ...(payload.silent === true ? { silent: true } : {}),
    ...(urgency !== undefined ? { urgency } : {}),
    ...(icon !== undefined ? { icon } : {}),
  };
}

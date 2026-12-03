import { getDesktopBridge } from "@/platform/bridge.ts";
import { bytesToBase64DataUrl } from "./fileViewerUtils.ts";

const MAX_HEIC_CACHE_ENTRIES = 24;
const decodedUrlCache = new Map<string, string>();

/** Returns true when a filename or MIME type represents a HEIC/HEIF image. */
export function isHeicFile(nameOrUrl: string, mimeType?: string | null): boolean {
  if (mimeType && /^image\/hei[cf]/i.test(mimeType.trim())) return true;
  const clean = nameOrUrl.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  return clean.endsWith(".heic") || clean.endsWith(".heif");
}

function storeCachedUrl(key: string, url: string): void {
  if (decodedUrlCache.has(key)) {
    const existing = decodedUrlCache.get(key);
    decodedUrlCache.delete(key);
    if (existing && existing !== url && existing.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(existing);
    }
  } else if (decodedUrlCache.size >= MAX_HEIC_CACHE_ENTRIES) {
    const oldestKey = decodedUrlCache.keys().next().value;
    if (typeof oldestKey === "string") {
      const oldestUrl = decodedUrlCache.get(oldestKey);
      decodedUrlCache.delete(oldestKey);
      if (oldestUrl?.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(oldestUrl);
      }
    }
  }
  decodedUrlCache.set(key, url);
}

/** Decodes HEIC/HEIF bytes to a displayable PNG object/data URL via Electron main process with bounded LRU caching. */
export async function decodeHeicBytesToBlobUrl(
  cacheKey: string,
  bytes: ArrayBuffer | Uint8Array,
): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  const cached = decodedUrlCache.get(cacheKey);
  if (cached) {
    decodedUrlCache.delete(cacheKey);
    decodedUrlCache.set(cacheKey, cached);
    return { ok: true, url: cached };
  }

  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const res = await getDesktopBridge().files.decodeHeic(raw);
  if (!res.ok || !res.bytes || res.bytes.byteLength === 0) {
    return {
      ok: false,
      reason: res.reason ?? "This platform could not decode the HEIC photo. Save the file to open it externally.",
    };
  }

  const normalizedBytes = new Uint8Array(res.bytes);
  const url =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(new Blob([normalizedBytes], { type: res.mimeType ?? "image/png" }))
      : bytesToBase64DataUrl(normalizedBytes, res.mimeType ?? "image/png");

  storeCachedUrl(cacheKey, url);
  return { ok: true, url };
}

/** Revokes and clears all cached decoded HEIC preview URLs. */
export function clearHeicPreviewCache(): void {
  for (const url of decodedUrlCache.values()) {
    if (url.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  }
  decodedUrlCache.clear();
}

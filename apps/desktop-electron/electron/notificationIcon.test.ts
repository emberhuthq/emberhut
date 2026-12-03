// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NativeImage } from "electron";
import {
  buildElectronNotificationOptions,
  clearNotificationIconCache,
  isValidNotificationDataUrl,
  renderBadgePngBuffer,
  resolveNotificationNativeImage,
  type NativeImageFactory,
} from "./notificationIcon.ts";

afterEach(() => {
  clearNotificationIconCache();
});

function createFakeImage(empty = false): NativeImage {
  return {
    isEmpty: () => empty,
  } as unknown as NativeImage;
}

describe("Electron nativeImage room badge helper", () => {
  it("encodes valid anti-aliased RGBA PNG buffers for badge hex colors", () => {
    const orange = renderBadgePngBuffer("#E0501E", 64);
    const blue = renderBadgePngBuffer("#2563EB", 64);

    // Valid PNG magic header
    expect(orange.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // IHDR chunk immediately follows signature with width=64, height=64
    expect(orange.subarray(12, 16).toString("ascii")).toBe("IHDR");
    expect(orange.readUInt32BE(16)).toBe(64);
    expect(orange.readUInt32BE(20)).toBe(64);
    // Ends with IEND chunk
    expect(orange.subarray(orange.length - 8, orange.length - 4).toString("ascii")).toBe("IEND");
    expect(Buffer.compare(orange, blue)).not.toBe(0);
  });

  it("validates PNG/JPEG base64 data URLs and rejects unsafe or oversized payloads", () => {
    const validPng = `data:image/png;base64,${renderBadgePngBuffer("#059669", 32).toString("base64")}`;
    expect(isValidNotificationDataUrl(validPng)).toBe(true);
    expect(isValidNotificationDataUrl("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==")).toBe(true);

    expect(isValidNotificationDataUrl("data:image/svg+xml;utf8,<svg></svg>")).toBe(false);
    expect(isValidNotificationDataUrl("javascript:alert(1)")).toBe(false);
    expect(isValidNotificationDataUrl("file:///etc/passwd")).toBe(false);
    expect(isValidNotificationDataUrl("data:image/png;base64,short")).toBe(false);
    expect(isValidNotificationDataUrl(`data:image/png;base64,${"A".repeat(600_000)}`)).toBe(false);
  });

  it("builds Notification options with silent, urgency, cached dataUrl icon, and badge buffer fallback", () => {
    const fakeUrlImg = createFakeImage(false);
    const fakeBufImg = createFakeImage(false);
    const createFromDataURL = vi.fn(() => fakeUrlImg);
    const createFromBuffer = vi.fn(() => fakeBufImg);
    const factory: NativeImageFactory = { createFromDataURL, createFromBuffer };

    const validDataUrl = `data:image/png;base64,${renderBadgePngBuffer("#2563EB", 32).toString("base64")}`;
    const optsWithDataUrl = buildElectronNotificationOptions(
      {
        title: "Production Ops",
        body: "Deployment succeeded",
        silent: true,
        urgency: "critical",
        icon: { kind: "badge", glyph: "🚀", color: "#2563EB" },
        iconDataUrl: validDataUrl,
      },
      factory,
    );

    expect(optsWithDataUrl.title).toBe("Production Ops");
    expect(optsWithDataUrl.body).toBe("Deployment succeeded");
    expect(optsWithDataUrl.silent).toBe(true);
    expect(optsWithDataUrl.urgency).toBe("critical");
    expect(optsWithDataUrl.icon).toBe(fakeUrlImg);
    expect(createFromDataURL).toHaveBeenCalledTimes(1);

    // Second call with identical data URL hits in-memory cache
    const cachedImg = resolveNotificationNativeImage({ iconDataUrl: validDataUrl }, factory);
    expect(cachedImg).toBe(fakeUrlImg);
    expect(createFromDataURL).toHaveBeenCalledTimes(1);

    // Fallback to pure-Node PNG buffer when iconDataUrl is absent/unsafe
    const optsFallback = buildElectronNotificationOptions(
      {
        title: "Build Room",
        body: "Alert",
        silent: false,
        urgency: "low",
        icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
        iconDataUrl: "data:image/svg+xml;base64,PHN2Zz4=",
      },
      factory,
    );
    expect(optsFallback.silent).toBeUndefined();
    expect(optsFallback.urgency).toBe("low");
    expect(optsFallback.icon).toBe(fakeBufImg);
    expect(createFromBuffer).toHaveBeenCalledTimes(1);
  });
});

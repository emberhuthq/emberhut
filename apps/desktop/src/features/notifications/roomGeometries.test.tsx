import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { validateGeometryShape, validateRoomNotificationDraft, areRoomNotificationPrefsEqual } from "@/state/roomNotifications.ts";
import { RoomGeometryMark } from "./RoomGeometryMark.tsx";
import {
  ROOM_GEOMETRIES,
  ROOM_GEOMETRY_SHAPES,
  FILL,
  defaultRoomGeometry,
  defaultRoomGeometryColor,
  isRoomGeometryShape,
  parseRoomGeometryShape,
  roomGeometryColorCss,
  roomGeometryColorHex,
  roomGeometryLabel,
  roomIconColorId,
} from "./roomGeometries.ts";
import { renderGeometryIconDataUrl, resolveRoomNotificationIconDataUrl } from "./roomIconRenderer.ts";

afterEach(cleanup);

describe("room geometries", () => {
  it("exposes the sixteen canonical keys in picker order, each with a mark", () => {
    expect(ROOM_GEOMETRY_SHAPES).toEqual([
      "orb",
      "orbit",
      "ring",
      "concentric",
      "eclipse",
      "split",
      "prism",
      "diamond",
      "hex",
      "frame",
      "quad",
      "triad",
      "spark",
      "crosshair",
      "arch",
      "waves",
    ]);
    for (const shape of ROOM_GEOMETRY_SHAPES) {
      expect(ROOM_GEOMETRIES[shape].length).toBeGreaterThan(0);
      for (const [d] of ROOM_GEOMETRIES[shape]) expect(d).toMatch(/^M[\d.]/);
      // Every mark has a solid part: never a hollow outline.
      expect(ROOM_GEOMETRIES[shape].some(([, paint]) => paint === FILL)).toBe(true);
    }
    expect(roomGeometryLabel("concentric")).toBe("Concentric");
  });

  it("parses keys leniently but only accepts known shapes", () => {
    expect(parseRoomGeometryShape("  Orbit ")).toBe("orbit");
    expect(parseRoomGeometryShape("circle")).toBeNull();
    expect(isRoomGeometryShape("hex")).toBe(true);
    expect(isRoomGeometryShape("HEX")).toBe(false);
    expect(validateGeometryShape("HEX")).toEqual({ ok: true, value: "hex" });
    expect(validateGeometryShape("blob").ok).toBe(false);
  });

  it("gives every room a deterministic, well-spread default", () => {
    expect(["1", "2", "3", "4", "5"].map(defaultRoomGeometry)).toEqual(["diamond", "arch", "split", "spark", "concentric"]);
    const firstSixteen = new Set(Array.from({ length: 16 }, (_, i) => defaultRoomGeometry(String(i + 1))));
    expect(firstSixteen.size).toBe(16);
    expect(defaultRoomGeometry("Design Review")).toBe(defaultRoomGeometry("Design Review"));
    expect(ROOM_GEOMETRY_SHAPES).toContain(defaultRoomGeometry("Design Review"));
    expect(defaultRoomGeometry(" 7 ")).toBe(defaultRoomGeometry("7"));
  });

  it("gives every room a vivid default hue and maps palette colours to theme tokens", () => {
    const firstTen = new Set(Array.from({ length: 10 }, (_, i) => defaultRoomGeometryColor(String(i + 1))));
    expect(firstTen.size).toBe(10);
    expect(defaultRoomGeometryColor("Design Review")).toBe(defaultRoomGeometryColor(" Design Review "));
    // Either shade of a palette hue names it; the stored deep hex paints with the theme-adaptive token.
    expect(roomIconColorId("#4f46e5")).toBe("indigo");
    expect(roomIconColorId("#818CF8")).toBe("indigo");
    expect(roomGeometryColorCss("#0D9488", "3")).toBe("var(--eh-room-teal)");
    // Earlier tints keep their colour; no colour falls back to the room's own hue, never a grey.
    expect(roomGeometryColorCss("#5B74A8", "3")).toBe("#5B74A8");
    expect(roomGeometryColorCss(null, "3")).toBe(`var(--eh-room-${defaultRoomGeometryColor("3")})`);
    expect(roomGeometryColorHex("#818CF8", "3")).toBe("#4F46E5");
    expect(roomGeometryColorHex("#5B74A8", "3")).toBe("#5B74A8");
  });

  it("renders filled, even-odd marks in the colour it is given", () => {
    const { container, rerender } = render(<RoomGeometryMark shape="orbit" size={20} />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveAttribute("data-shape", "orbit");
    expect(svg).toHaveAttribute("fill", "currentColor");
    expect(svg).toHaveAttribute("fill-rule", "evenodd");
    expect(svg).not.toHaveAttribute("stroke");
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    rerender(<RoomGeometryMark shape="orbit" size={20} color="var(--eh-room-teal)" />);
    expect(container.querySelector("svg")!.getAttribute("style")).toContain("--eh-room-teal");
  });

  it("validates geometry drafts and compares colours case-insensitively", () => {
    const base = { mode: "all", priority: "normal", sound: "default", preview: "full" } as const;
    const ok = validateRoomNotificationDraft({ ...base, icon: { kind: "geometry", shape: " Prism ", color: "#c2643f" } });
    expect(ok).toEqual({ ok: true, value: { ...base, icon: { kind: "geometry", shape: "prism", color: "#C2643F" } } });
    const bad = validateRoomNotificationDraft({ ...base, icon: { kind: "geometry", shape: "blob", color: "teal" } });
    expect(bad.ok).toBe(false);
    expect(
      areRoomNotificationPrefsEqual(
        { ...base, icon: { kind: "geometry", shape: "hex", color: "#3e8a8f" } },
        { ...base, icon: { kind: "geometry", shape: "hex", color: "#3E8A8F" } },
      ),
    ).toBe(true);
    expect(
      areRoomNotificationPrefsEqual(
        { ...base, icon: { kind: "geometry", shape: "hex" } },
        { ...base, icon: { kind: "geometry", shape: "ring" } },
      ),
    ).toBe(false);
  });

  it("skips rasterizing under jsdom and for unknown shapes", async () => {
    expect(renderGeometryIconDataUrl("blob")).toBeNull();
    expect(renderGeometryIconDataUrl("hex", "#3E8A8F")).toBeNull();
    await expect(resolveRoomNotificationIconDataUrl({ kind: "geometry", shape: "hex" })).resolves.toBeNull();
  });
});

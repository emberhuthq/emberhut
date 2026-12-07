import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { validateGeometryShape, validateRoomNotificationDraft, areRoomNotificationPrefsEqual } from "@/state/roomNotifications.ts";
import { RoomGeometryMark } from "./RoomGeometryMark.tsx";
import {
  ROOM_GEOMETRIES,
  ROOM_GEOMETRY_SHAPES,
  defaultRoomGeometry,
  isRoomGeometryShape,
  parseRoomGeometryShape,
  roomGeometryLabel,
  roomGeometryStrokeWidth,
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

  it("thickens the hairline at small sizes", () => {
    expect(roomGeometryStrokeWidth(16)).toBeGreaterThan(roomGeometryStrokeWidth(24));
    expect(roomGeometryStrokeWidth(24)).toBeGreaterThan(roomGeometryStrokeWidth(40));
  });

  it("renders monochrome in currentColor and tints with a chosen colour", () => {
    const { container, rerender } = render(<RoomGeometryMark shape="orbit" size={20} />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveAttribute("data-shape", "orbit");
    expect(svg).toHaveAttribute("stroke", "currentColor");
    expect(svg.getAttribute("style")).toBeNull();
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    expect(svg.querySelector("path")).toHaveAttribute("fill", "currentColor");
    rerender(<RoomGeometryMark shape="orbit" size={20} color="#5B74A8" />);
    expect(container.querySelector("svg")!.getAttribute("style")).toContain("color");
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

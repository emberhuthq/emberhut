/**
 * Room geometry emblems: sixteen quiet geometric marks drawn on a 24×24 grid. The keys are the canonical shape keys the
 * server validates (`RoomNotificationIcon` kind `geometry`) and the Mobile app mirrors one-to-one.
 *
 * Every mark is a short list of SVG path parts, so the same data drives the inline SVG and the canvas (`Path2D`)
 * rasterizer used for native notification icons. A part is stroked by default (the stroke width follows the rendered
 * size), filled with the same ink when marked `FILL`, or stroked at reduced opacity when marked `SOFT`, which keeps a
 * calm solid/hollow balance.
 */

export const ROOM_GEOMETRY_SHAPES = [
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
] as const;

export type RoomGeometryShape = (typeof ROOM_GEOMETRY_SHAPES)[number];

/** Opacity of a mark's recessive (`SOFT`) parts. */
export const ROOM_GEOMETRY_SOFT_OPACITY = 0.42;

/** How a part is painted: stroked (0), filled (1), or a recessive soft stroke (2). */
export type RoomGeometryPaint = 0 | 1 | 2;
export const FILL = 1;
export const SOFT = 2;

/** One SVG path on the 24-unit grid, with how it is painted (stroked when omitted). */
export type RoomGeometryPart = readonly [d: string, paint?: RoomGeometryPaint];

/** A full circle as two half-arcs. */
const o = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

export const ROOM_GEOMETRIES: Readonly<Record<RoomGeometryShape, readonly RoomGeometryPart[]>> = {
  orb: [
    [o(12, 12, 3.75), FILL],
    [o(12, 12, 8.25), SOFT],
  ],
  orbit: [[o(12, 12, 3.4), FILL], ["M21.135 7.933A10 3.6 -24 1 0 2.865 16.067A10 3.6 -24 1 0 21.135 7.933Z"]],
  ring: [[o(12, 12, 8.25)]],
  concentric: [[o(12, 12, 8.5)], [o(12, 12, 4.25)]],
  eclipse: [
    [o(12, 12, 8.5), SOFT],
    ["M11.894 3.499A8.5 8.5 0 1 0 20.006 14.857A7 7 0 1 1 11.894 3.499Z", FILL],
  ],
  split: [[o(12, 12, 8.25)], ["M12 3.75A8.25 8.25 0 0 0 12 20.25Z", FILL]],
  prism: [["M12 4.25L20.25 18.75H3.75Z"], [o(12, 13.9, 1.6), FILL]],
  diamond: [["M12 3L21 12L12 21L3 12Z"], ["M12 8.75L15.25 12L12 15.25L8.75 12Z", FILL]],
  hex: [["M12 3L19.79 7.5V16.5L12 21L4.21 16.5V7.5Z"]],
  frame: [
    ["M8.5 4h7a4.5 4.5 0 0 1 4.5 4.5v7a4.5 4.5 0 0 1-4.5 4.5h-7A4.5 4.5 0 0 1 4 15.5v-7A4.5 4.5 0 0 1 8.5 4Z"],
    [o(12, 12, 2.75), FILL],
  ],
  quad: [[o(7.75, 7.75, 2.6) + o(16.25, 7.75, 2.6) + o(7.75, 16.25, 2.6) + o(16.25, 16.25, 2.6), FILL]],
  triad: [
    ["M12 6.4L18.5 17.6H5.5Z", SOFT],
    [o(12, 6.4, 2.6) + o(18.5, 17.6, 2.6) + o(5.5, 17.6, 2.6), FILL],
  ],
  spark: [["M12 3Q13 11 21 12Q13 13 12 21Q11 13 3 12Q11 11 12 3Z", FILL]],
  crosshair: [["M12 3.5V8.5M12 15.5V20.5M3.5 12H8.5M15.5 12H20.5"], [o(12, 12, 1.75), FILL]],
  arch: [["M5.5 20V11.5A6.5 6.5 0 0 1 18.5 11.5V20M3.5 20H20.5"]],
  waves: [["M4 7q2-2 4 0t4 0t4 0t4 0M4 12q2-2 4 0t4 0t4 0t4 0M4 17q2-2 4 0t4 0t4 0t4 0"]],
};

/** Whether `value` is one of the canonical geometry keys (exact match). */
export function isRoomGeometryShape(value: unknown): value is RoomGeometryShape {
  return typeof value === "string" && Object.hasOwn(ROOM_GEOMETRIES, value);
}

/** Trims and lowercases `raw`, returning the canonical key or `null` when it is not a known geometry. */
export function parseRoomGeometryShape(raw: string): RoomGeometryShape | null {
  const key = raw.trim().toLowerCase();
  return isRoomGeometryShape(key) ? key : null;
}

/** The geometry's display label: its key, capitalized ("Orbit"). */
export function roomGeometryLabel(shape: string): string {
  return shape.charAt(0).toUpperCase() + shape.slice(1);
}

/**
 * The quiet emblem a room shows when it has no custom icon. Numeric keys (room ids) step through the set by 7, which is
 * coprime with 16, so neighbouring rooms land on visually different marks and the first sixteen never repeat; other
 * keys hash with 32-bit FNV-1a over UTF-16 code units. Mobile uses the identical rule.
 */
export function defaultRoomGeometry(roomKey: string): RoomGeometryShape {
  const key = roomKey.trim();
  if (/^\d{1,15}$/.test(key)) {
    return ROOM_GEOMETRY_SHAPES[((Number(key) % 16) * 7) % 16]!;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
  }
  return ROOM_GEOMETRY_SHAPES[hash % 16]!;
}

/** Stroke width (in 24-unit grid space) that keeps the hairline crisp at the rendered pixel size. */
export function roomGeometryStrokeWidth(pixelSize: number): number {
  return pixelSize <= 18 ? 2.1 : pixelSize <= 26 ? 1.85 : 1.6;
}

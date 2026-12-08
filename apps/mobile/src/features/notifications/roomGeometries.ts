/**
 * Room geometry emblems: sixteen filled, colourful geometric marks drawn on a 24×24 grid. The keys are the canonical shape keys the
 * server validates (`RoomNotificationIcon` kind `geometry`); this registry mirrors the Desktop one path for path.
 *
 * Every mark is a short list of SVG path parts, drawn here with react-native-svg (Desktop draws the same paths as
 * inline SVG and on canvas). Every part is filled with the even-odd rule: `FILL` parts are solid and `SOFT` parts a
 * lighter facet of the same hue, so each mark reads as a sculptural, colourful silhouette and never as a hollow outline.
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

/** Opacity of a mark's recessive (`SOFT`) facets. */
export const ROOM_GEOMETRY_SOFT_OPACITY = 0.42;

/** How a part is painted: a solid fill (1) or a recessive facet fill at `ROOM_GEOMETRY_SOFT_OPACITY` (2). */
export type RoomGeometryPaint = 1 | 2;
export const FILL = 1;
export const SOFT = 2;

/** One SVG path on the 24-unit grid (filled with the even-odd rule, so inner contours cut out) and its paint. */
export type RoomGeometryPart = readonly [d: string, paint: RoomGeometryPaint];

/** A full circle as two half-arcs. */
const o = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** A rounded wave band 2.6 units tall whose top edge starts at (3, y): two crests over the 18-unit width. */
const wave = (y: number) => `M3 ${y}q2.25-2.6 4.5 0t4.5 0t4.5 0t4.5 0v2.6q-2.25 2.6-4.5 0t-4.5 0t-4.5 0t-4.5 0Z`;

/**
 * Sixteen sculptural, filled marks: solid silhouettes with crisp even-odd cutouts and a lighter facet where a second
 * plane helps the shape read. They hold together from 14px in the sidebar to 40px in the picker preview.
 */
export const ROOM_GEOMETRIES: Readonly<Record<RoomGeometryShape, readonly RoomGeometryPart[]>> = {
  orb: [
    [o(12, 12, 9), SOFT],
    [o(12, 12, 5.5), FILL],
  ],
  orbit: [
    [
      "M21.592 7.73A10.5 4.2 -24 1 0 2.408 16.27A10.5 4.2 -24 1 0 21.592 7.73ZM20.039 8.421A8.8 2.7 -24 1 1 3.961 15.579A8.8 2.7 -24 1 1 20.039 8.421Z",
      SOFT,
    ],
    [o(12, 12, 4.6), FILL],
  ],
  ring: [[o(12, 12, 9) + o(12, 12, 5.4), FILL]],
  concentric: [
    [o(12, 12, 9.25) + o(12, 12, 7), FILL],
    [o(12, 12, 4.5), FILL],
  ],
  eclipse: [
    [o(12, 12, 9), SOFT],
    ["M11.894 3.499A8.5 8.5 0 1 0 20.006 14.857A7 7 0 1 1 11.894 3.499Z", FILL],
  ],
  split: [
    [o(12, 12, 9), SOFT],
    ["M12 3A9 9 0 0 0 12 21Z", FILL],
  ],
  prism: [["M12 3.2L21.3 19.6H2.7Z" + o(12, 14.3, 2.3), FILL]],
  diamond: [
    ["M12 2.5L21.5 12L12 21.5L2.5 12Z", SOFT],
    ["M12 7L17 12L12 17L7 12Z", FILL],
  ],
  hex: [["M12 2.5L20.23 7.25V16.75L12 21.5L3.77 16.75V7.25ZM12 7.73L8.3 9.86V14.14L12 16.27L15.7 14.14V9.86Z", FILL]],
  frame: [
    ["M8 3.5h8a4.5 4.5 0 0 1 4.5 4.5v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5Z" + o(12, 12, 3.6), FILL],
    [o(12, 12, 1.7), FILL],
  ],
  quad: [
    [o(7.5, 7.5, 3.1) + o(16.5, 16.5, 3.1), FILL],
    [o(16.5, 7.5, 3.1) + o(7.5, 16.5, 3.1), SOFT],
  ],
  triad: [
    ["M12 5.6L18.9 17.5H5.1Z", SOFT],
    [o(12, 5.6, 2.9) + o(18.9, 17.5, 2.9) + o(5.1, 17.5, 2.9), FILL],
  ],
  spark: [
    [o(12, 12, 9), SOFT],
    ["M12 2.5Q13.2 10.8 21.5 12Q13.2 13.2 12 21.5Q10.8 13.2 2.5 12Q10.8 10.8 12 2.5Z", FILL],
  ],
  crosshair: [
    [o(12, 12, 9), SOFT],
    ["M11 3.5h2V9h-2ZM11 15h2v5.5h-2ZM3.5 11H9v2H3.5ZM15 11h5.5v2H15Z" + o(12, 12, 2), FILL],
  ],
  arch: [
    ["M3.5 21V11.5a8.5 8.5 0 0 1 17 0V21h-4.75v-9.5a3.75 3.75 0 0 0-7.5 0V21Z", FILL],
    ["M8.25 21v-9.5a3.75 3.75 0 0 1 7.5 0V21Z", SOFT],
  ],
  waves: [
    [wave(5.4) + wave(16), FILL],
    [wave(10.7), SOFT],
  ],
};

/**
 * The room-icon palette: ten curated hues, a luminous shade for the dark themes and a deeper one for Light (the same as
 * Desktop). A room stores the deep hex; either shade names its hue.
 */
export const ROOM_ICON_PALETTE = [
  { id: "indigo", label: "Indigo", bright: "#818CF8", deep: "#4F46E5" },
  { id: "cobalt", label: "Cobalt", bright: "#60A5FA", deep: "#2563EB" },
  { id: "teal", label: "Teal", bright: "#2DD4BF", deep: "#0D9488" },
  { id: "emerald", label: "Emerald", bright: "#34D399", deep: "#059669" },
  { id: "amber", label: "Amber", bright: "#FBBF24", deep: "#D97706" },
  { id: "ember", label: "Ember", bright: "#FB923C", deep: "#EA580C" },
  { id: "rose", label: "Rose", bright: "#FB7185", deep: "#E11D48" },
  { id: "violet", label: "Violet", bright: "#A78BFA", deep: "#7C3AED" },
  { id: "fuchsia", label: "Fuchsia", bright: "#E879F9", deep: "#C026D3" },
  { id: "sky", label: "Sky", bright: "#38BDF8", deep: "#0284C7" },
] as const;

export type RoomIconColorId = (typeof ROOM_ICON_PALETTE)[number]["id"];

/** The FNV-1a 32-bit hash of a key's UTF-16 code units. */
function fnv1a(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash;
}

/** The palette hue a room shows when it has no colour of its own (Desktop uses the identical rule). */
export function defaultRoomGeometryColor(roomKey: string): RoomIconColorId {
  const key = roomKey.trim();
  const index = /^\d{1,15}$/.test(key) ? (Number(key) * 3 + 1) % 10 : fnv1a(key) % 10;
  return ROOM_ICON_PALETTE[index]!.id;
}

/** The palette hue a stored `#RRGGBB` names (its deep or its bright shade), or `null` for any other colour. */
export function roomIconColorId(color: string | null | undefined): RoomIconColorId | null {
  const hex = color?.trim().toUpperCase();
  if (!hex) return null;
  return ROOM_ICON_PALETTE.find((c) => c.deep === hex || c.bright === hex)?.id ?? null;
}

/** A palette hue's shade for the scheme on screen. */
export function roomIconShade(id: RoomIconColorId, scheme: "light" | "dark"): string {
  const hue = ROOM_ICON_PALETTE.find((c) => c.id === id)!;
  return scheme === "dark" ? hue.bright : hue.deep;
}

/**
 * The colour a room's geometry paints with: its palette hue in the scheme's shade, any other valid hex as it is, and
 * the room's own default hue when none is stored. Never a grey.
 */
export function roomGeometryColor(color: string | null | undefined, roomKey: string, scheme: "light" | "dark"): string {
  const id = roomIconColorId(color);
  if (id) return roomIconShade(id, scheme);
  const hex = color?.trim();
  if (hex && /^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toUpperCase();
  return roomIconShade(defaultRoomGeometryColor(roomKey), scheme);
}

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
 * The emblem a room shows when it has no custom icon. Numeric keys (room ids) step through the set by 7, which is
 * coprime with 16, so neighbouring rooms land on visually different marks and the first sixteen never repeat; other
 * keys hash with 32-bit FNV-1a over UTF-16 code units. Desktop uses the identical rule.
 */
export function defaultRoomGeometry(roomKey: string): RoomGeometryShape {
  const key = roomKey.trim();
  if (/^\d{1,15}$/.test(key)) {
    return ROOM_GEOMETRY_SHAPES[((Number(key) % 16) * 7) % 16]!;
  }
  return ROOM_GEOMETRY_SHAPES[fnv1a(key) % 16]!;
}

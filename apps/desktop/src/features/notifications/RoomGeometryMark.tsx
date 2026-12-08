import { ROOM_GEOMETRIES, ROOM_GEOMETRY_SOFT_OPACITY, SOFT, type RoomGeometryShape } from "./roomGeometries.ts";

export interface RoomGeometryMarkProps {
  shape: RoomGeometryShape;
  /** Rendered size in px (16 sidebar, 20 header, 24 card, 40 preview). */
  size?: number;
  /** The CSS colour it paints with (a `--eh-room-*` token or a hex); omitted paints in `currentColor`. */
  color?: string | null;
  className?: string;
}

/** A room's geometric emblem: a filled, even-odd silhouette with a lighter facet, as crisp inline SVG on the 24-unit grid. */
export function RoomGeometryMark({ shape, size = 16, color, className }: RoomGeometryMarkProps) {
  return (
    <svg
      data-shape={shape}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
      style={color ? { color } : undefined}
      className={className ? `shrink-0 ${className}` : "shrink-0"}
    >
      {ROOM_GEOMETRIES[shape].map(([d, paint], i) => (
        <path key={i} d={d} {...(paint === SOFT && { opacity: ROOM_GEOMETRY_SOFT_OPACITY })} />
      ))}
    </svg>
  );
}

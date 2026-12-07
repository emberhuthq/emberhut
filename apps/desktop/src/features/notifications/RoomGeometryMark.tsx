import {
  FILL,
  ROOM_GEOMETRIES,
  ROOM_GEOMETRY_SOFT_OPACITY,
  SOFT,
  roomGeometryStrokeWidth,
  type RoomGeometryShape,
} from "./roomGeometries.ts";

export interface RoomGeometryMarkProps {
  shape: RoomGeometryShape;
  /** Rendered size in px (16 sidebar, 20 header, 24 card, 40 preview). */
  size?: number;
  /** Optional `#RRGGBB` tint; omitted draws in `currentColor` (the theme's monochrome ink). */
  color?: string | null;
  className?: string;
}

/** A room's geometric emblem as crisp inline SVG on the shared 24-unit grid. */
export function RoomGeometryMark({ shape, size = 16, color, className }: RoomGeometryMarkProps) {
  return (
    <svg
      data-shape={shape}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={roomGeometryStrokeWidth(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={color ? { color } : undefined}
      className={className ? `shrink-0 ${className}` : "shrink-0"}
    >
      {ROOM_GEOMETRIES[shape].map(([d, paint], i) => (
        <path
          key={i}
          d={d}
          {...(paint === FILL && { fill: "currentColor", stroke: "none" })}
          {...(paint === SOFT && { opacity: ROOM_GEOMETRY_SOFT_OPACITY })}
        />
      ))}
    </svg>
  );
}

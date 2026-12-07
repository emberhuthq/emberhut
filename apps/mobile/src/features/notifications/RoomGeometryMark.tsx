import Svg, { Path } from "react-native-svg";
import { useTheme } from "@/theme";
import { FILL, ROOM_GEOMETRIES, ROOM_GEOMETRY_SOFT_OPACITY, SOFT, roomGeometryStrokeWidth, type RoomGeometryShape } from "./roomGeometries";

export interface RoomGeometryMarkProps {
  shape: RoomGeometryShape;
  /** Rendered size in points. */
  size?: number;
  /** Optional `#RRGGBB` tint; omitted draws in the theme's secondary ink. */
  color?: string | null;
  /** Muted rooms recede. */
  muted?: boolean;
}

/** A room's geometric emblem on the shared 24-unit grid, drawn with react-native-svg. */
export function RoomGeometryMark({ shape, size = 24, color, muted = false }: RoomGeometryMarkProps) {
  const { colors } = useTheme();
  const ink = color ?? colors.textSecondary;
  return (
    <Svg
      testID={`room-geometry-${shape}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      strokeWidth={roomGeometryStrokeWidth(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={muted ? 0.55 : 1}
    >
      {ROOM_GEOMETRIES[shape].map(([d, paint], i) => (
        <Path
          key={i}
          d={d}
          fill={paint === FILL ? ink : "none"}
          stroke={paint === FILL ? "none" : ink}
          opacity={paint === SOFT ? ROOM_GEOMETRY_SOFT_OPACITY : 1}
        />
      ))}
    </Svg>
  );
}

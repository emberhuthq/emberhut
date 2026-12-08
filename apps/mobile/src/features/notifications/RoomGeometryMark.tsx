import Svg, { Path } from "react-native-svg";
import { useTheme } from "@/theme";
import { ROOM_GEOMETRIES, ROOM_GEOMETRY_SOFT_OPACITY, SOFT, type RoomGeometryShape } from "./roomGeometries";

export interface RoomGeometryMarkProps {
  shape: RoomGeometryShape;
  /** Rendered size in points. */
  size?: number;
  /** The colour it paints with (resolve it with `roomGeometryColor`); omitted paints in the secondary ink. */
  color?: string | null;
  /** Muted rooms recede. */
  muted?: boolean;
}

/** A room's geometric emblem: a filled, even-odd silhouette with a lighter facet, on the shared 24-unit grid. */
export function RoomGeometryMark({ shape, size = 24, color, muted = false }: RoomGeometryMarkProps) {
  const { colors } = useTheme();
  const ink = color ?? colors.textSecondary;
  return (
    <Svg testID={`room-geometry-${shape}`} width={size} height={size} viewBox="0 0 24 24" opacity={muted ? 0.55 : 1}>
      {ROOM_GEOMETRIES[shape].map(([d, paint], i) => (
        <Path key={i} d={d} fill={ink} fillRule="evenodd" opacity={paint === SOFT ? ROOM_GEOMETRY_SOFT_OPACITY : 1} />
      ))}
    </Svg>
  );
}

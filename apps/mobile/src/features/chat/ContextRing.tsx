import * as Haptics from "expo-haptics";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { RoomContextUsage } from "@/api";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Text } from "@/ui";
import { clampContextPercent, contextSeverity, formatTokenCount, type ContextSeverity } from "./contextFormat";

function ringColor(severity: ContextSeverity, colors: ReturnType<typeof useTheme>["colors"]): string {
  if (severity === "danger") return colors.danger;
  if (severity === "warning") return colors.warning;
  return colors.accent;
}

/** Compact 14px circular SVG progress ring indicating context window occupancy. */
export function ContextRing({ percent, severity, size = 14 }: { percent: number; severity: ContextSeverity; size?: number }) {
  const { colors } = useTheme();
  const clamped = clampContextPercent(percent);
  const strokeWidth = 2;
  const center = size / 2;
  const radius = center - strokeWidth / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - clamped / 100);
  const stroke = ringColor(severity, colors);

  return (
    <View style={{ width: size, height: size, transform: [{ rotate: "-90deg" }] }}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle cx={center} cy={center} r={radius} stroke={colors.border} strokeWidth={strokeWidth} fill="none" opacity={0.6} />
        {clamped > 0 ? (
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            fill="none"
          />
        ) : null}
      </Svg>
    </View>
  );
}

/** Compact interactive context ring + tabular percentage pill for the room runtime strip. */
export function ContextPill({ usage, onPress }: { usage: RoomContextUsage; onPress: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const pct = clampContextPercent(usage.percent);
  const severity = contextSeverity(pct);
  const textTone = severity === "danger" ? "danger" : severity === "warning" ? "warning" : "secondary";
  const a11yLabel = `Context usage ${pct}%, ${formatTokenCount(usage.usedTokens)} of ${formatTokenCount(usage.maxTokens)} tokens${usage.estimated ? ", estimated" : ""}`;

  return (
    <Pressable
      onPress={() => {
        inBackground(Haptics.selectionAsync(), "ContextPill: selectionAsync");
        onPress();
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityHint="Opens conversation context details"
      style={({ pressed }) => [
        styles.pill,
        {
          borderRadius: radius.pill,
          paddingHorizontal: spacing.xs,
          backgroundColor: pressed ? colors.surfaceRaised : "transparent",
        },
      ]}
    >
      <ContextRing percent={pct} severity={severity} />
      <Text variant="footnote" weight="600" tone={textTone} style={styles.percent}>
        {`${pct}%`}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 2,
    flexShrink: 0,
  },
  percent: {
    fontVariant: ["tabular-nums"],
  },
});

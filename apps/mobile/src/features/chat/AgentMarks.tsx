import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { helperHueColor, type HelperGlyph } from "./agentSurfaces";

const GRID = [0, 1, 2];

function LiveDot({ delay, working, reduced }: { delay: number; working: boolean; reduced: boolean }) {
  const { colors } = useTheme();
  const opacity = useSharedValue(working ? 0.22 : 0.5);
  useEffect(() => {
    if (!working || reduced) {
      cancelAnimation(opacity);
      opacity.value = working ? 0.7 : 0.5;
      return;
    }
    // The desktop's 2s wave: up to 0.92 over 0.7s, back to 0.22 over 1.3s, staggered along the diagonal.
    opacity.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(0.92, { duration: 700, easing: Easing.inOut(Easing.sin) }),
          withTiming(0.22, { duration: 1300, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(opacity);
  }, [delay, working, reduced, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.dot, { backgroundColor: working ? colors.text : colors.textTertiary }, style]} />;
}

/** The quiet dotted live mark: a 3×3 grid, a slow wave while working. */
export function LiveMark({ working = true }: { working?: boolean }) {
  const reduced = useReducedMotion();
  return (
    <View style={styles.grid} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {GRID.map((row) => (
        <View key={row} style={styles.gridRow}>
          {GRID.map((col) => (
            <LiveDot key={col} delay={(row + col) * 160} working={working} reduced={reduced} />
          ))}
        </View>
      ))}
    </View>
  );
}

/** One phase word with a 2.2s linear breath beside the live mark. Never a timer. */
export function PhaseWord({ label }: { label: string }) {
  const reduced = useReducedMotion();
  const glow = useSharedValue(1);
  useEffect(() => {
    if (reduced) {
      cancelAnimation(glow);
      glow.value = 1;
      return;
    }
    glow.value = withRepeat(
      withSequence(withTiming(0.55, { duration: 1100, easing: Easing.linear }), withTiming(1, { duration: 1100, easing: Easing.linear })),
      -1,
      false,
    );
    return () => cancelAnimation(glow);
  }, [reduced, glow]);
  const style = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <View
      testID="phase-word"
      style={styles.row}
      accessibilityRole="text"
      accessibilityLabel={`Working: ${label}`}
      accessibilityLiveRegion="polite"
    >
      <LiveMark />
      <Animated.View style={[styles.shrink, style]}>
        <Text variant="chat" tone="secondary" numberOfLines={1}>
          {label}
        </Text>
      </Animated.View>
    </View>
  );
}

/** A helper: a 28pt pill with its hue disc and glyph, then a plain status word. */
export function HelperChip({ name, hue, glyph, status }: { name: string; hue: number; glyph: HelperGlyph; status: string }) {
  const { colors } = useTheme();
  return (
    <View testID="helper-chip" style={styles.row} accessibilityLabel={`Helper ${name}, ${status}`}>
      <View style={[styles.chip, { backgroundColor: colors.surfaceL3, borderColor: colors.border }]}>
        <View style={[styles.disc, { backgroundColor: helperHueColor(colors, hue) }]}>
          <Icon name={glyph} size={10} color={colors.background} />
        </View>
        <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.shrink}>
          {name}
        </Text>
      </View>
      <Text variant="footnote" tone="tertiary">
        {status}
      </Text>
    </View>
  );
}

/** "Worked for 1m 4s ▾": the turn's recap, folded until tapped. */
export function WorkedRecap({ label, children, onOpen }: { label: string; children?: ReactNode; onOpen?: () => void }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View testID="worked-recap" style={styles.recap}>
      <Pressable
        onPress={() => {
          if (!open) onOpen?.();
          setOpen((was) => !was);
        }}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${open ? "hide the steps" : "show the steps"}`}
        style={styles.row}
      >
        <Text variant="chat" tone="secondary">
          {label}
        </Text>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={14} color={colors.textSecondary} />
      </Pressable>
      {open && children ? <View style={[styles.recapBody, { borderLeftColor: colors.border }]}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  shrink: { flexShrink: 1, minWidth: 0 },
  grid: { width: 18, height: 18, justifyContent: "space-between", padding: 2 },
  gridRow: { flexDirection: "row", justifyContent: "space-between" },
  dot: { width: 3, height: 3, borderRadius: 1.5 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    maxWidth: 192,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 6,
    paddingRight: 8,
  },
  disc: { width: 16, height: 16, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  recap: { gap: 8 },
  recapBody: { marginLeft: 7, paddingLeft: 18, borderLeftWidth: StyleSheet.hairlineWidth, gap: 8 },
});

import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { inBackground } from "@/log";
import { minTap, useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { HOLD_CONFIRM_MS, isHoldComplete, shortHoldMessage } from "./holdConfirm";

export interface HoldToConfirmButtonProps {
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
  loading?: boolean;
  durationMs?: number;
  testID?: string;
}

/**
 * Tier 3 safety gate: blocks single taps and requires a smooth 1.2s press-and-hold with visual progress fill before
 * invoking `onConfirm`. Releasing early resets the fill and explains why single taps are blocked.
 */
export function HoldToConfirmButton({
  label,
  onConfirm,
  disabled = false,
  loading = false,
  durationMs = HOLD_CONFIRM_MS,
  testID,
}: HoldToConfirmButtonProps) {
  const { colors, radius, spacing } = useTheme();
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [progress] = useState(() => new Animated.Value(0));
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animRef = useRef<Animated.CompositeAnimation | null>(null);
  const firedRef = useRef(false);
  const inactive = disabled || loading;

  const clearHold = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (animRef.current) {
      animRef.current.stop();
      animRef.current = null;
    }
    setHolding(false);
  };

  useEffect(() => () => clearHold(), []);

  const startHold = () => {
    if (inactive) return;
    clearHold();
    firedRef.current = false;
    setHint(null);
    setHolding(true);
    const now = Date.now();
    startedAtRef.current = now;
    progress.setValue(0);
    inBackground(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light), "HoldToConfirm: impact");
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: durationMs,
      easing: Easing.linear,
      useNativeDriver: false,
    });
    animRef.current = anim;
    anim.start();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      animRef.current = null;
      firedRef.current = true;
      startedAtRef.current = null;
      setHolding(false);
      setHint(null);
      inBackground(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success), "HoldToConfirm: confirm");
      onConfirm();
    }, durationMs);
  };

  const endHold = () => {
    const startedAt = startedAtRef.current;
    startedAtRef.current = null;
    if (firedRef.current) return;
    clearHold();
    progress.setValue(0);
    if (startedAt !== null) {
      const elapsed = Date.now() - startedAt;
      if (!isHoldComplete(elapsed, durationMs)) {
        setHint(shortHoldMessage(elapsed, durationMs));
      }
    }
  };

  const fillWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });
  const durationLabel = `${(durationMs / 1000).toFixed(1)}s`;

  return (
    <View style={{ gap: spacing.xs }}>
      <Pressable
        testID={testID}
        onPressIn={startHold}
        onPressOut={endHold}
        disabled={inactive}
        accessibilityRole="button"
        accessibilityLabel={`${label}. Hold for ${durationLabel} to confirm`}
        accessibilityHint="Single taps are blocked on high-stakes actions"
        accessibilityState={{ disabled: inactive, busy: loading }}
        style={[
          styles.button,
          {
            minHeight: minTap,
            borderRadius: radius.md,
            borderColor: colors.danger,
            backgroundColor: `${colors.danger}1A`,
            paddingHorizontal: spacing.lg,
            opacity: inactive ? 0.5 : 1,
          },
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              width: fillWidth,
              backgroundColor: colors.danger,
              opacity: holding ? 0.34 : 0,
            },
          ]}
        />
        {loading ? (
          <ActivityIndicator color={colors.danger} />
        ) : (
          <View style={[styles.row, { gap: spacing.sm }]}>
            <View style={[styles.left, { gap: spacing.sm }]}>
              <Icon name="lock-closed" size={16} color={colors.danger} />
              <Text variant="headline" weight="600" style={{ color: colors.danger, flexShrink: 1 }} numberOfLines={1}>
                {holding ? "Keep holding…" : label}
              </Text>
            </View>
            <View
              style={[styles.badge, { borderRadius: radius.pill, backgroundColor: `${colors.danger}26`, paddingHorizontal: spacing.sm }]}
            >
              <Text variant="caption" weight="700" style={[styles.tnums, { color: colors.danger }]}>
                {durationLabel}
              </Text>
            </View>
          </View>
        )}
      </Pressable>
      {hint ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.hintBox,
            {
              gap: spacing.xs,
              padding: spacing.sm,
              borderRadius: radius.sm,
              backgroundColor: `${colors.danger}18`,
              borderColor: `${colors.danger}44`,
            },
          ]}
        >
          <Icon name="alert-circle" size={14} color={colors.danger} />
          <Text variant="footnote" tone="danger" style={styles.flex}>
            {hint}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    borderWidth: 1,
    justifyContent: "center",
    overflow: "hidden",
  },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  left: { flexDirection: "row", alignItems: "center", flex: 1 },
  badge: { paddingVertical: 2 },
  tnums: { fontVariant: ["tabular-nums"] },
  hintBox: { flexDirection: "row", alignItems: "center", borderWidth: 1 },
  flex: { flex: 1 },
});

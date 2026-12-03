import { useEffect, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { useTheme } from "@/theme";
import { Text } from "./Text";

export type ActivityLoaderSize = "sm" | "md";
export type ActivityLoaderTone = "ember" | "accent";

export interface ActivityPalette {
  core: string;
  highlight: string;
  facet: string;
  halo: string;
}

const SIZE_PX: Record<ActivityLoaderSize, number> = {
  sm: 14,
  md: 18,
};

const PRIMARY_STAR_PATH = "M 12 1.8 Q 13.9 10.1 22.2 12 Q 13.9 13.9 12 22.2 Q 10.1 13.9 1.8 12 Q 10.1 10.1 12 1.8 Z";
const FACET_STAR_PATH = "M 12 3.4 Q 13.35 10.65 20.6 12 Q 13.35 13.35 12 20.6 Q 10.65 13.35 3.4 12 Q 10.65 10.65 12 3.4 Z";

const EMBER_PALETTES: Readonly<Record<string, { dark: ActivityPalette; light: ActivityPalette }>> = {
  ember: {
    dark: { core: "#F9733A", highlight: "#FFD4A3", facet: "#FB923C", halo: "rgba(255, 146, 72, 0.36)" },
    light: { core: "#D94B1A", highlight: "#FFAD66", facet: "#EA6A2E", halo: "rgba(232, 93, 42, 0.24)" },
  },
  amber: {
    dark: { core: "#F5A623", highlight: "#FFF0B3", facet: "#FBBF24", halo: "rgba(245, 166, 35, 0.34)" },
    light: { core: "#C97510", highlight: "#FFD166", facet: "#E8922D", halo: "rgba(224, 138, 30, 0.22)" },
  },
  coral: {
    dark: { core: "#F47267", highlight: "#FFD4CC", facet: "#FB8B80", halo: "rgba(244, 114, 103, 0.34)" },
    light: { core: "#D64541", highlight: "#FFA69E", facet: "#EC645B", halo: "rgba(232, 85, 80, 0.24)" },
  },
  blue: {
    dark: { core: "#60A5FA", highlight: "#DBEAFE", facet: "#93C5FD", halo: "rgba(96, 165, 250, 0.34)" },
    light: { core: "#2563EB", highlight: "#93C5FD", facet: "#3B82F6", halo: "rgba(59, 130, 246, 0.22)" },
  },
};

function isColorLiteral(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.startsWith("#") ||
    trimmed.startsWith("rgb(") ||
    trimmed.startsWith("rgba(") ||
    trimmed.startsWith("hsl(") ||
    trimmed.startsWith("hsla(")
  );
}

function haloForColor(color: string, scheme: "light" | "dark"): string {
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `${trimmed}${scheme === "light" ? "36" : "52"}`;
  }
  return scheme === "light" ? "rgba(232, 93, 42, 0.22)" : "rgba(255, 146, 72, 0.34)";
}

/**
 * Resolves a symbolic ember tint (`"ember"`, `"amber"`, `"coral"`, `"blue"`) or explicit CSS/hex literal
 * into valid concrete fills for `react-native-svg` so symbolic tokens are never passed directly into SVG fills.
 */
export function resolveActivityPalette(
  tint: string | null | undefined,
  scheme: "light" | "dark",
  fallbackAccent = "#E85D2A",
  tone: ActivityLoaderTone = "ember",
): ActivityPalette {
  const clean = tint?.trim() ?? "";
  if (tone === "accent" || (clean !== "" && isColorLiteral(clean))) {
    const base =
      clean !== "" && isColorLiteral(clean)
        ? clean
        : isColorLiteral(fallbackAccent)
          ? fallbackAccent.trim()
          : EMBER_PALETTES.ember![scheme].core;
    return {
      core: base,
      highlight: scheme === "light" ? "#FFE0B8" : "#FFF3E0",
      facet: base,
      halo: haloForColor(base, scheme),
    };
  }
  const key = clean.toLowerCase();
  const entry = EMBER_PALETTES[key] ?? EMBER_PALETTES.ember!;
  return scheme === "light" ? entry.light : entry.dark;
}

export interface ActivityGlyphProps {
  size?: ActivityLoaderSize | number;
  tone?: ActivityLoaderTone;
  tint?: string | null;
  accentColor?: string;
  reducedMotion?: boolean;
  testID?: string;
}

/**
 * Smooth 60fps UI-thread kinetic starburst glyph powered by Reanimated transforms and SVG paths.
 * Falls back cleanly to a crisp static multi-facet star under Reduce Motion.
 */
export function ActivityGlyph({ size = "md", tone = "ember", tint, accentColor, reducedMotion: reducedProp, testID }: ActivityGlyphProps) {
  const { colors, scheme } = useTheme();
  const systemReduced = useReducedMotion();
  const reduced = reducedProp ?? systemReduced;
  const palette = resolveActivityPalette(tint, scheme, accentColor ?? colors.accent, tone);
  const px = typeof size === "number" ? size : SIZE_PX[size];

  const frontAngle = useSharedValue(0);
  const backAngle = useSharedValue(45);
  const breath = useSharedValue(0.35);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(frontAngle);
      cancelAnimation(backAngle);
      cancelAnimation(breath);
      frontAngle.value = 0;
      backAngle.value = 45;
      breath.value = 0.5;
      return;
    }

    frontAngle.value = withRepeat(withTiming(360, { duration: 14_000, easing: Easing.linear }), -1, false);
    backAngle.value = withRepeat(withTiming(45 - 360, { duration: 10_000, easing: Easing.linear }), -1, false);
    breath.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1_100, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 1_100, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );

    return () => {
      cancelAnimation(frontAngle);
      cancelAnimation(backAngle);
      cancelAnimation(breath);
    };
  }, [reduced, frontAngle, backAngle, breath]);

  const haloStyle = useAnimatedStyle(() => {
    if (reduced) {
      return { opacity: 0.48, transform: [{ scale: 0.9 }] };
    }
    return {
      opacity: 0.42 + 0.52 * breath.value,
      transform: [{ scale: 0.84 + 0.3 * breath.value }],
    };
  }, [reduced]);

  const facetStyle = useAnimatedStyle(() => {
    if (reduced) {
      return { opacity: 0.56, transform: [{ rotate: "45deg" }, { scale: 0.86 }] };
    }
    return {
      opacity: 0.46 + 0.28 * breath.value,
      transform: [{ rotate: `${backAngle.value}deg` }, { scale: 0.96 - 0.12 * breath.value }],
    };
  }, [reduced]);

  const frontStyle = useAnimatedStyle(() => {
    if (reduced) {
      return { transform: [{ rotate: "0deg" }, { scale: 1 }] };
    }
    return {
      transform: [{ rotate: `${frontAngle.value}deg` }, { scale: 0.91 + 0.14 * breath.value }],
    };
  }, [reduced]);

  const coreStyle = useAnimatedStyle(() => {
    if (reduced) {
      return { opacity: 0.9, transform: [{ scale: 1 }] };
    }
    return {
      opacity: 0.78 + 0.22 * breath.value,
      transform: [{ scale: 0.88 + 0.24 * breath.value }],
    };
  }, [reduced]);

  const coreSize = Math.max(3, Math.round(px * 0.22));

  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.glyphContainer, { width: px, height: px }]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, styles.layer, { backgroundColor: palette.halo, borderRadius: px / 2 }, haloStyle]} />
      <Animated.View style={[StyleSheet.absoluteFill, styles.layer, facetStyle]}>
        <Svg width={px} height={px} viewBox="0 0 24 24">
          <Path d={FACET_STAR_PATH} fill={palette.facet} />
          <Circle cx="5.4" cy="5.4" r="1.05" fill={palette.highlight} opacity={0.72} />
          <Circle cx="18.6" cy="18.6" r="1.05" fill={palette.highlight} opacity={0.72} />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, styles.layer, frontStyle]}>
        <Svg width={px} height={px} viewBox="0 0 24 24">
          <Path d={PRIMARY_STAR_PATH} fill={palette.core} />
        </Svg>
      </Animated.View>
      <Animated.View
        style={[
          styles.coreDot,
          { width: coreSize, height: coreSize, borderRadius: coreSize / 2, backgroundColor: palette.highlight },
          coreStyle,
        ]}
      />
    </View>
  );
}

export interface ActivityLoaderProps {
  label?: string;
  elapsed?: string | null;
  size?: ActivityLoaderSize;
  tone?: ActivityLoaderTone;
  tint?: string | null;
  accentColor?: string;
  reducedMotion?: boolean;
  accessible?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Kinetic activity & thinking indicator with 60fps native starburst glyph,
 * feathered Reanimated luminance sweep on status text, and tabular elapsed time.
 */
export function ActivityLoader({
  label,
  elapsed,
  size = "md",
  tone = "ember",
  tint,
  accentColor,
  reducedMotion: reducedProp,
  accessible = true,
  accessibilityLabel,
  style,
  testID,
}: ActivityLoaderProps) {
  const { colors, spacing } = useTheme();
  const systemReduced = useReducedMotion();
  const reduced = reducedProp ?? systemReduced;

  const [labelWidth, setLabelWidth] = useState(0);
  const sweep = useSharedValue(0);
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (reduced || !label) {
      cancelAnimation(sweep);
      cancelAnimation(pulse);
      sweep.value = 0;
      pulse.value = 1;
      return;
    }

    sweep.value = withRepeat(withTiming(1, { duration: 2_100, easing: Easing.inOut(Easing.sin) }), -1, false);
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.68, { duration: 1_050, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 1_050, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );

    return () => {
      cancelAnimation(sweep);
      cancelAnimation(pulse);
    };
  }, [reduced, label, sweep, pulse]);

  const outerBandWidth = labelWidth > 0 ? Math.max(44, Math.round(labelWidth * 0.46)) : 0;
  const coreBandWidth = outerBandWidth > 0 ? Math.max(22, Math.round(outerBandWidth * 0.46)) : 0;
  const bandInset = Math.round((outerBandWidth - coreBandWidth) / 2);

  const pulseStyle = useAnimatedStyle(
    () => ({
      opacity: reduced || labelWidth > 0 ? 1 : pulse.value,
    }),
    [reduced, labelWidth],
  );

  const outerWindowStyle = useAnimatedStyle(() => {
    const start = -outerBandWidth;
    const end = labelWidth;
    const x = start + (end - start) * sweep.value;
    return { transform: [{ translateX: x }] };
  }, [labelWidth, outerBandWidth]);

  const outerCounterStyle = useAnimatedStyle(() => {
    const start = -outerBandWidth;
    const end = labelWidth;
    const x = start + (end - start) * sweep.value;
    return { transform: [{ translateX: -x }] };
  }, [labelWidth, outerBandWidth]);

  const coreWindowStyle = useAnimatedStyle(() => {
    const start = -outerBandWidth + bandInset;
    const end = labelWidth + bandInset;
    const x = start + (end - start) * sweep.value;
    return { transform: [{ translateX: x }] };
  }, [labelWidth, outerBandWidth, bandInset]);

  const coreCounterStyle = useAnimatedStyle(() => {
    const start = -outerBandWidth + bandInset;
    const end = labelWidth + bandInset;
    const x = start + (end - start) * sweep.value;
    return { transform: [{ translateX: -x }] };
  }, [labelWidth, outerBandWidth, bandInset]);

  const handleLabelLayout = (event: LayoutChangeEvent) => {
    const measured = Math.ceil(event.nativeEvent.layout.width);
    if (measured > 0 && measured !== labelWidth) {
      setLabelWidth(measured);
    }
  };

  const textVariant = size === "sm" ? "caption" : "callout";
  const rowGap = size === "sm" ? spacing.xs + 2 : spacing.sm;
  const spoken = accessibilityLabel ?? ([label, elapsed].filter(Boolean).join(", ") || "Working");

  return (
    <View
      testID={testID ?? "activity-loader"}
      accessible={accessible}
      accessibilityLiveRegion="polite"
      accessibilityLabel={spoken}
      style={[styles.row, { gap: rowGap }, style]}
    >
      <ActivityGlyph size={size} tone={tone} tint={tint} accentColor={accentColor} reducedMotion={reduced} />
      {label ? (
        <View style={styles.labelWrap}>
          <Animated.View style={pulseStyle} onLayout={handleLabelLayout}>
            <Text variant={textVariant} tone="secondary" weight="500" numberOfLines={1}>
              {label}
            </Text>
          </Animated.View>
          {!reduced && labelWidth > 0 ? (
            <>
              <Animated.View
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.shimmerClip, styles.outerShimmer, { width: outerBandWidth }, outerWindowStyle]}
              >
                <Animated.View style={[{ width: labelWidth }, outerCounterStyle]}>
                  <Text variant={textVariant} weight="500" numberOfLines={1} style={{ color: colors.text }}>
                    {label}
                  </Text>
                </Animated.View>
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.shimmerClip, styles.coreShimmer, { width: coreBandWidth }, coreWindowStyle]}
              >
                <Animated.View style={[{ width: labelWidth }, coreCounterStyle]}>
                  <Text variant={textVariant} weight="500" numberOfLines={1} style={{ color: colors.text }}>
                    {label}
                  </Text>
                </Animated.View>
              </Animated.View>
            </>
          ) : null}
        </View>
      ) : null}
      {elapsed ? (
        <Text variant="caption" tone="tertiary" style={styles.timer}>
          {elapsed}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", minWidth: 0 },
  glyphContainer: { alignItems: "center", justifyContent: "center", flexShrink: 0 },
  layer: { alignItems: "center", justifyContent: "center" },
  coreDot: { flexShrink: 0 },
  labelWrap: { position: "relative", overflow: "hidden", flexShrink: 1, minWidth: 0 },
  shimmerClip: { position: "absolute", top: 0, bottom: 0, left: 0, overflow: "hidden" },
  outerShimmer: { opacity: 0.42 },
  coreShimmer: { opacity: 0.92 },
  timer: { fontVariant: ["tabular-nums"], flexShrink: 0 },
});

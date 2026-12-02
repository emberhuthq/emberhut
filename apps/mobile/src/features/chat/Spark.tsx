import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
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
import Svg, { Path } from "react-native-svg";
import { resolveEmberPalette } from "./emberPalette";

const STAR_PATH = "M 12 2 Q 13.6 10.4 22 12 Q 13.6 13.6 12 22 Q 10.4 13.6 2 12 Q 10.4 10.4 12 2 Z";

export { resolveEmberPalette } from "./emberPalette";

/**
 * Living Ember Mark: smooth radial halo breathe + dual counter-rotating ember rays + luminous core dot.
 * Keeps layout outside Reanimated worklets (`StyleSheet.absoluteFill` on static styles only) and stops smoothly under Reduce Motion.
 */
export function Spark({ color, fallbackAccent, size = 18 }: { color?: string | null; fallbackAccent?: string; size?: number }) {
  const reduced = useReducedMotion();
  const palette = resolveEmberPalette(color, fallbackAccent);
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

    frontAngle.value = withRepeat(withTiming(360, { duration: 18_000, easing: Easing.linear }), -1, false);
    backAngle.value = withRepeat(withTiming(45 - 360, { duration: 11_000, easing: Easing.linear }), -1, false);
    breath.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 950, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 950, easing: Easing.inOut(Easing.sin) }),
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
    const scale = 0.88 + 0.34 * breath.value;
    const opacity = 0.14 + 0.14 * breath.value;
    return {
      opacity,
      transform: [{ scale }],
    };
  });

  const backStyle = useAnimatedStyle(() => {
    const scale = 0.72 * (1.14 - 0.12 * breath.value);
    return {
      opacity: 0.38,
      transform: [{ rotate: `${backAngle.value}deg` }, { scale }],
    };
  });

  const frontStyle = useAnimatedStyle(() => {
    const scale = 0.86 + 0.14 * breath.value;
    return {
      transform: [{ rotate: `${frontAngle.value}deg` }, { scale }],
    };
  });

  const coreStyle = useAnimatedStyle(() => {
    const scale = 0.9 + 0.2 * breath.value;
    return {
      transform: [{ scale }],
    };
  });

  const coreSize = Math.max(3, Math.round(size * 0.24));

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.layer, { backgroundColor: palette.glow, borderRadius: size / 2 }, haloStyle]}
      />
      <Animated.View style={[StyleSheet.absoluteFill, styles.layer, backStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path d={STAR_PATH} fill={palette.glow} />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, styles.layer, frontStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path d={STAR_PATH} fill={palette.core} />
        </Svg>
      </Animated.View>
      <Animated.View
        style={[
          styles.coreDot,
          { width: coreSize, height: coreSize, borderRadius: coreSize / 2, backgroundColor: palette.glow },
          coreStyle,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center" },
  layer: { alignItems: "center", justifyContent: "center" },
  coreDot: { opacity: 0.92 },
});

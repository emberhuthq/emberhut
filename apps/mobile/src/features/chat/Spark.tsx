import { useEffect } from "react";
import { View } from "react-native";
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

const STAR_PATH = "M 12 2 Q 13.6 10.4 22 12 Q 13.6 13.6 12 22 Q 10.4 13.6 2 12 Q 10.4 10.4 12 2 Z";

/**
 * Dual counter-rotating breathing four-point star matching Claude Code & Desktop's `spark()`.
 * Holds still when Reduce Motion is enabled.
 */
export function Spark({ color, size = 18 }: { color: string; size?: number }) {
  const reduced = useReducedMotion();
  const frontAngle = useSharedValue(0);
  const backAngle = useSharedValue(45);
  const breath = useSharedValue(0);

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

    frontAngle.value = withRepeat(withTiming(360, { duration: 24_000, easing: Easing.linear }), -1, false);
    backAngle.value = withRepeat(withTiming(45 - 360, { duration: 12_000, easing: Easing.linear }), -1, false);
    breath.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 920, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 920, easing: Easing.inOut(Easing.sin) }),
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

  const frontStyle = useAnimatedStyle(() => {
    const scale = 0.84 + 0.16 * breath.value;
    return {
      position: "absolute",
      width: size,
      height: size,
      transform: [{ rotate: `${frontAngle.value}deg` }, { scale }],
    };
  }, [size]);

  const backStyle = useAnimatedStyle(() => {
    const scale = 0.72 * (1.16 - 0.16 * breath.value);
    return {
      position: "absolute",
      width: size,
      height: size,
      opacity: 0.35,
      transform: [{ rotate: `${backAngle.value}deg` }, { scale }],
    };
  }, [size]);

  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={backStyle}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path d={STAR_PATH} fill={color} />
        </Svg>
      </Animated.View>
      <Animated.View style={frontStyle}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path d={STAR_PATH} fill={color} />
        </Svg>
      </Animated.View>
    </View>
  );
}

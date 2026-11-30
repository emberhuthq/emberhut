import { memo, useEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "@/theme";
import { StreamingMarkdown } from "@/ui";
import { parseBlocks } from "@/ui/markdownParse";
import { useTextPacer } from "./useTextPacer";

const corner = 6;

/** Live streaming assistant reply bubble with 60fps reveal pacer and pulsing cursor dot. */
export const StreamingBubble = memo(function StreamingBubble({
  text,
  turnId,
  onLink,
  showCursor = true,
}: {
  text: string;
  turnId?: number | null;
  onLink: (url: string) => void;
  showCursor?: boolean;
}) {
  const { colors, spacing } = useTheme();
  const reduced = useReducedMotion();
  const { visibleText } = useTextPacer(turnId, text);
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (reduced || !showCursor) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.35, { duration: 450, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 450, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(pulse);
  }, [reduced, showCursor, pulse]);

  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const rich = useMemo(() => parseBlocks(visibleText).some((block) => block.kind !== "para"), [visibleText]);

  if (visibleText.trim() === "") return null;

  return (
    <Animated.View
      entering={reduced ? undefined : FadeIn.duration(160)}
      style={[styles.wrap, rich && styles.wrapWide, { marginTop: spacing.xs }]}
    >
      <View
        testID="streaming-bubble"
        style={[
          styles.bubble,
          !rich && styles.bubbleFit,
          {
            backgroundColor: colors.bubbleTheirs,
            borderColor: colors.bubbleTheirsEdge,
            borderWidth: StyleSheet.hairlineWidth,
            borderBottomLeftRadius: corner,
            paddingHorizontal: spacing.md + 2,
            paddingVertical: spacing.sm + 1,
            gap: spacing.xs,
          },
        ]}
      >
        <StreamingMarkdown text={visibleText} split taskRefs onLink={onLink} />
        {showCursor && !reduced ? <Animated.View style={[styles.dot, { backgroundColor: colors.accent }, dotStyle]} /> : null}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  wrap: { alignSelf: "flex-start", maxWidth: "88%" },
  wrapWide: { width: "88%", alignItems: "stretch" },
  bubble: { borderRadius: 19 },
  bubbleFit: { alignSelf: "flex-start" },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 2 },
});

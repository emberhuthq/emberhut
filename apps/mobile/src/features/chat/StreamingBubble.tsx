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
import { assistantSurfaceStyle } from "./chatSurface";
import { hasMarkdownBlockSyntax } from "./streamingLayout";
import { useTextPacer } from "./useTextPacer";

/** Live streaming assistant reply with 60fps reveal pacer and pulsing cursor dot, matching open or bubble chat layout. */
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
  const theme = useTheme();
  const { colors, spacing } = theme;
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
  const rich = useMemo(() => hasMarkdownBlockSyntax(visibleText), [visibleText]);

  if (visibleText.trim() === "") return null;

  const surface = assistantSurfaceStyle(theme, rich);

  return (
    <Animated.View entering={reduced ? undefined : FadeIn.duration(160)} style={[surface.container, { marginTop: spacing.xs }]}>
      <View testID="streaming-bubble" style={[surface.surface, { gap: spacing.xs }]}>
        <StreamingMarkdown text={visibleText} split taskRefs onLink={onLink} />
        {showCursor && !reduced ? <Animated.View style={[styles.dot, { backgroundColor: colors.accent }, dotStyle]} /> : null}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 2 },
});

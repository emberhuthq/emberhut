import { Pressable, StyleSheet, View } from "react-native";
import type { SuggestedReply } from "@/api";
import { useTheme } from "@/theme";
import { Text } from "@/ui";
import { quickReplyText } from "./quickReplyChips";

export interface QuickRepliesProps {
  replies: readonly SuggestedReply[];
  onPick: (text: string) => void;
}

/** One-tap answers under the room's newest reply: quiet outlined pills; a tap sends the chip's message. */
export function QuickReplies({ replies, onPick }: QuickRepliesProps) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View testID="quick-replies" accessibilityLabel="Quick replies" style={[styles.row, { gap: spacing.sm, paddingTop: spacing.xs }]}>
      {replies.map((reply) => (
        <Pressable
          key={reply.label}
          accessibilityRole="button"
          accessibilityHint="Sends this as your reply"
          onPress={() => onPick(quickReplyText(reply))}
          style={({ pressed }) => [
            styles.pill,
            {
              borderRadius: radius.pill,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.xs + 2,
            },
          ]}
        >
          <Text variant="footnote" weight="600" numberOfLines={1}>
            {reply.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap" },
  pill: { borderWidth: StyleSheet.hairlineWidth, maxWidth: "100%" },
});

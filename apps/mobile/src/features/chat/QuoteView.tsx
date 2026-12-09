import { Pressable, StyleSheet, View } from "react-native";
import type { ChatQuote } from "@/api";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { plainText } from "@/ui/markdownParse";
import { slopFor } from "./composerText";
import { quoteCardSurfaceStyle, type QuoteCardVariant } from "./composerSurface";

export interface QuoteViewProps {
  quote: ChatQuote;
  onBubble?: boolean;
  variant?: QuoteCardVariant;
  onRemove?: () => void;
  removeLabel?: string;
  testID?: string;
  /** Full width, growing with its comment: a sent bubble whose quotes carry comments. */
  wide?: boolean;
}

const removeSize = 22;
const removeSlop = slopFor(removeSize);

/** Compact quote card with vertical bar and clamped excerpt; under it the person's comment on it, or a Reply pill. */
export function QuoteView({ quote, onBubble = false, variant, onRemove, removeLabel, testID, wide = false }: QuoteViewProps) {
  const { colors, radius } = useTheme();
  const resolvedVariant: QuoteCardVariant = variant ?? (onBubble ? "user-bubble" : "assistant");
  const cardSurface = quoteCardSurfaceStyle(colors, radius, resolvedVariant);
  const excerpt = quote.quoted ? quote.text.replace(/\s+/g, " ").trim() : "";
  const words = excerpt || plainText(quote.text).trim() || (quote.file ? quote.file.name : "");
  const isComposer = resolvedVariant === "composer";
  const comment = quote.comment?.trim();

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        isComposer ? styles.composerCard : styles.bubbleCard,
        wide && styles.wideCard,
        {
          backgroundColor: cardSurface.backgroundColor,
          borderColor: cardSurface.borderColor,
          borderWidth: cardSurface.borderWidth,
          borderRadius: cardSurface.borderRadius,
        },
      ]}
    >
      <View style={[styles.bodyRow, onRemove ? styles.bodyWithRemove : undefined]}>
        <View style={[styles.bar, { backgroundColor: cardSurface.barColor }]} />
        <Text
          variant="footnote"
          numberOfLines={wide ? 2 : 3}
          ellipsizeMode="tail"
          style={[styles.excerpt, { color: cardSurface.textColor }]}
        >
          {words}
        </Text>
      </View>

      {comment ? (
        <Text testID="quote-card-comment" variant="footnote" style={[styles.comment, { color: colors.text }]}>
          {comment}
        </Text>
      ) : wide ? null : (
        <View
          testID="quote-card-pill"
          style={[
            styles.pill,
            {
              backgroundColor: cardSurface.pillBackgroundColor,
              borderRadius: radius.pill,
            },
          ]}
        >
          <Text variant="caption" weight="500" style={{ color: cardSurface.textColor }}>
            Reply
          </Text>
        </View>
      )}

      {onRemove && (
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={removeLabel ?? "Clear reply quote"}
          hitSlop={removeSlop}
          style={({ pressed }) => [
            styles.removeBtn,
            {
              backgroundColor: cardSurface.pillBackgroundColor,
              borderColor: cardSurface.borderColor,
            },
            pressed && styles.pressed,
          ]}
        >
          <Icon name="close" size={12} color={colors.textSecondary} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    justifyContent: "space-between",
    padding: 10,
    position: "relative",
  },
  composerCard: {
    width: 150,
    height: 96,
  },
  bubbleCard: {
    width: 146,
    height: 92,
  },
  wideCard: {
    width: "100%",
    height: "auto",
    gap: 8,
  },
  comment: {
    lineHeight: 18,
  },
  bodyRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 7,
  },
  bodyWithRemove: {
    paddingRight: 20,
  },
  bar: {
    width: 2.5,
    minHeight: 14,
    alignSelf: "stretch",
    marginVertical: 2,
    borderRadius: 999,
  },
  excerpt: {
    flex: 1,
    minWidth: 0,
    lineHeight: 17,
  },
  pill: {
    alignSelf: "flex-start",
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  removeBtn: {
    position: "absolute",
    top: 6,
    right: 6,
    width: removeSize,
    height: removeSize,
    borderRadius: removeSize / 2,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.6,
  },
});

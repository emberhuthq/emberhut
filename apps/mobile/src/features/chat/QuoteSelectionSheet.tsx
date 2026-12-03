import { useMemo, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import type { ChatMsg } from "@/api";
import { useTheme } from "@/theme";
import { Button, Sheet, Text } from "@/ui";
import { extractSelectedQuote, selectableMessageText } from "./quoteSelection";

export interface QuoteSelectionSheetProps {
  message: ChatMsg | null;
  onClose: () => void;
  onQuote: (message: ChatMsg, excerpt: string) => void;
}

/** Modal sheet with a read-only selectable text view so users can highlight any phrase to quote into a reply. */
export function QuoteSelectionSheet({ message, onClose, onQuote }: QuoteSelectionSheetProps) {
  if (message === null) return null;
  return <QuoteSelectionSheetModal key={message.id} message={message} onClose={onClose} onQuote={onQuote} />;
}

function QuoteSelectionSheetModal({
  message,
  onClose,
  onQuote,
}: {
  message: ChatMsg;
  onClose: () => void;
  onQuote: (message: ChatMsg, excerpt: string) => void;
}) {
  const { colors, radius, spacing, type } = useTheme();
  const selectable = useMemo(() => selectableMessageText(message.text), [message.text]);
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const selectedQuote = useMemo(() => extractSelectedQuote(selectable, selection), [selectable, selection]);

  return (
    <Sheet
      visible
      title="Quote text"
      onClose={onClose}
      left={{ label: "Cancel", onPress: onClose }}
      footer={
        <Button
          label="Quote selection"
          variant="primary"
          block
          disabled={selectedQuote === null}
          onPress={() => {
            if (selectedQuote !== null) onQuote(message, selectedQuote);
          }}
        />
      }
    >
      <View style={[styles.body, { paddingHorizontal: spacing.lg, gap: spacing.sm }]}>
        {selectedQuote !== null ? (
          <View style={[styles.preview, { borderLeftColor: colors.accent, paddingLeft: spacing.sm }]}>
            <Text variant="footnote" tone="secondary" numberOfLines={2}>
              {`“${selectedQuote.replace(/\s+/g, " ")}”`}
            </Text>
          </View>
        ) : (
          <Text variant="caption" tone="secondary">
            Touch and drag to highlight any sentence or phrase.
          </Text>
        )}
        <TextInput
          value={selectable}
          editable={false}
          multiline
          scrollEnabled
          contextMenuHidden={false}
          textAlignVertical="top"
          onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
          accessibilityLabel="Message text to quote"
          style={[
            type.body,
            styles.input,
            {
              color: colors.text,
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.border,
              borderRadius: radius.md,
              padding: spacing.md,
            },
          ]}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: 4 },
  preview: { borderLeftWidth: 3 },
  input: {
    minHeight: 140,
    maxHeight: 280,
    borderWidth: StyleSheet.hairlineWidth,
  },
});

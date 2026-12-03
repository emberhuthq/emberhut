import { ScrollView, StyleSheet, View } from "react-native";
import type { PinnedMessage } from "@/api";
import { useTheme } from "@/theme";
import { Button, Icon, Sheet, Text } from "@/ui";
import { formatPinnedClock, pinnedAuthorLabel, pinnedPreviewText } from "./pinnedMessages";

export interface PinnedMessagesSheetProps {
  visible: boolean;
  pinned: readonly PinnedMessage[];
  assistantName?: string;
  onClose: () => void;
  onJump: (id: number) => void;
  onUnpin: (id: number) => void;
}

/** Bottom sheet listing every pinned message in the open room with Jump and Unpin actions. */
export function PinnedMessagesSheet({ visible, pinned, assistantName, onClose, onJump, onUnpin }: PinnedMessagesSheetProps) {
  const { colors, radius, spacing } = useTheme();
  const title = pinned.length > 0 ? `Pinned messages (${pinned.length})` : "Pinned messages";

  return (
    <Sheet visible={visible} title={title} onClose={onClose} right={{ label: "Done", onPress: onClose, strong: true }}>
      <ScrollView style={styles.list} contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.md }}>
        {pinned.map((item) => {
          const author = pinnedAuthorLabel(item, assistantName);
          const clock = formatPinnedClock(item.at);
          const meta = clock ? `${author} · ${clock}` : author;
          const preview = pinnedPreviewText(item);
          const fileLabel = item.file?.name?.trim() || (item.file ? "Attachment" : null);
          const showFile = fileLabel !== null && fileLabel.toLowerCase() !== preview.toLowerCase();

          return (
            <View
              key={item.id}
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderRadius: radius.md,
                  padding: spacing.md,
                  gap: spacing.xs + 2,
                },
              ]}
            >
              <View style={styles.metaRow}>
                <Icon name="pin" size={12} color={colors.accent} />
                <Text variant="caption" weight="600" tone="secondary">
                  {meta}
                </Text>
              </View>
              <Text variant="body" numberOfLines={3}>
                {preview}
              </Text>
              {showFile ? (
                <Text variant="caption" tone="secondary" numberOfLines={1}>
                  Attachment: {fileLabel}
                </Text>
              ) : null}
              <View style={[styles.actionsRow, { gap: spacing.sm }]}>
                <Button
                  label="Jump"
                  variant="secondary"
                  icon="arrow-up-outline"
                  onPress={() => {
                    onClose();
                    onJump(item.id);
                  }}
                />
                <Button label="Unpin" variant="plain" icon="pin-outline" onPress={() => onUnpin(item.id)} />
              </View>
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: {
    maxHeight: 420,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
  },
});

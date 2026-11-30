import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChooseModel, useEmberModel, useRoomTarget } from "@/state/queries";
import { useTheme } from "@/theme";
import { Text } from "@/ui";
import { changeFor, roomRows, type ModelRow } from "./model";
import { ModelRows } from "./ModelRows";

/**
 * Who thinks in a room, from the bottom of the screen: "Use default (…)" first, then the models, the one answering
 * checked. A choice applies from the room's next message; the sheet closes once the server has it, or says why not.
 */
export function ModelSheet({
  visible,
  room,
  roomName,
  onClose,
}: {
  visible: boolean;
  room: number;
  roomName: string;
  onClose: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const model = useEmberModel(visible);
  const target = useRoomTarget(room, visible);
  const choose = useChooseModel();
  const close = () => {
    choose.reset();
    onClose();
  };
  const pick = (row: ModelRow) => {
    const change = model.data ? changeFor(row, room) : null;
    if (!change) return close();
    choose.mutate(change, { onSuccess: close });
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" accessibilityRole="button" />
      <View
        style={{
          backgroundColor: colors.surface,
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          paddingTop: spacing.md,
          paddingBottom: insets.bottom + spacing.sm,
          gap: spacing.xs,
        }}
      >
        <View style={{ paddingHorizontal: spacing.lg, gap: 2, paddingBottom: spacing.xs }}>
          <Text variant="headline" numberOfLines={1}>
            Model in {roomName}
          </Text>
          <Text variant="footnote" tone="secondary">
            Answers from the room&apos;s next message. Its history and memory stay.
          </Text>
        </View>
        {model.data ? (
          <ModelRows rows={roomRows(model.data, room, target.data?.unavailable)} onChoose={pick} busy={choose.isPending} />
        ) : model.isError ? (
          <Text tone="danger" style={{ padding: spacing.lg }}>
            {model.error.message}
          </Text>
        ) : (
          <ActivityIndicator color={colors.accent} style={{ padding: spacing.lg }} />
        )}
        {choose.isError ? (
          <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.lg }}>
            {choose.error.message}
          </Text>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({ backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" } });

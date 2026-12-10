import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ModelRows } from "@/features/ember/ModelRows";
import type { ModelRow } from "@/features/ember/model";
import { taskModelRows } from "@/features/ember/tasksModel";
import { useProviderBadges } from "@/features/providers/useProviderBadges";
import { useApplySettings, useTasksModel } from "@/state/queries";
import { useTheme } from "@/theme";
import { Text } from "@/ui";

/**
 * A task's model, from the bottom of the screen: "Use default (…)" first, then the models, its own checked. Its next
 * session opens on it; the sheet closes once the server has it, or says why not.
 */
export function TaskModelSheet({
  visible,
  task,
  own,
  onClose,
}: {
  visible: boolean;
  task: number;
  own: string | null | undefined;
  onClose: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const model = useTasksModel(visible);
  const badges = useProviderBadges(visible);
  const apply = useApplySettings();
  const close = () => {
    apply.reset();
    onClose();
  };
  const pick = (row: ModelRow) => {
    if (row.checked) return close();
    apply.mutate({ taskSet: { id: task, model: row.choice?.model ?? "" } }, { onSuccess: close });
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
            Model for this task
          </Text>
          <Text variant="footnote" tone="secondary">
            Its next session opens on it. Gemini runs on the runner&apos;s ACP agent.
          </Text>
        </View>
        {model.data ? (
          <ModelRows
            rows={taskModelRows(model.data, own, badges.descriptors)}
            onChoose={pick}
            busy={apply.isPending}
            badgeFor={(row) => (row.choice ? badges.forModel(row.choice.model, row.choice.provider) : undefined)}
          />
        ) : model.isError ? (
          <Text tone="danger" style={{ padding: spacing.lg }}>
            {model.error.message}
          </Text>
        ) : (
          <ActivityIndicator color={colors.accent} style={{ padding: spacing.lg }} />
        )}
        {apply.isError ? (
          <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.lg }}>
            {apply.error.message}
          </Text>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({ backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" } });

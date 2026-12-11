import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProviderBadge } from "@/features/providers/ProviderBadge";
import { useProviderBadges } from "@/features/providers/useProviderBadges";
import { usePrefs } from "@/state/hooks";
import { useApplySettings, usePicker, useProviderPreferences, useProviders } from "@/state/queries";
import { minTap, useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { taskModelOptions, type TaskModelOption } from "./taskModelChoices";

/**
 * A task's model, from the bottom of the screen: "Use default (…)" first, then visible models from the room
 * picker, its own checked. Its next session opens on it; the sheet closes once the server has it, or says why not.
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
  const room = usePrefs((s) => s.room);
  const picker = usePicker(room, visible);
  const prefs = useProviderPreferences(visible);
  const providers = useProviders(visible);
  const badges = useProviderBadges(visible);
  const apply = useApplySettings();

  const close = () => {
    apply.reset();
    onClose();
  };

  const pick = (option: TaskModelOption) => {
    if (option.checked) return close();
    apply.mutate({ taskSet: { id: task, model: option.model } }, { onSuccess: close });
  };

  const rows = picker.data ? taskModelOptions(picker.data, prefs.data, providers.data, own) : [];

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
            Its next session opens on it using the configured provider.
          </Text>
        </View>
        {picker.data ? (
          <View>
            {rows.map((option, i) => {
              const badge = option.instance ? badges.forInstance(option.instance.id, option.instance.device) : undefined;
              return (
                <View key={option.key}>
                  {i > 0 ? <View style={[styles.hairline, { backgroundColor: colors.border, marginLeft: spacing.lg }]} /> : null}
                  <Pressable
                    onPress={() => pick(option)}
                    disabled={apply.isPending}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: option.checked }}
                    style={({ pressed }) => [
                      styles.row,
                      {
                        paddingHorizontal: spacing.lg,
                        paddingVertical: spacing.sm,
                        gap: spacing.md,
                        backgroundColor: pressed ? colors.surfaceRaised : "transparent",
                      },
                    ]}
                  >
                    {badge ? <ProviderBadge instance={badge} size={24} /> : null}
                    <View style={styles.rowText}>
                      <Text tone={option.checked ? "accent" : "primary"} weight={option.checked ? "600" : undefined} numberOfLines={1}>
                        {option.label}
                      </Text>
                      <Text variant="footnote" tone="secondary" numberOfLines={1}>
                        {option.detail}
                      </Text>
                    </View>
                    {option.checked ? <Icon name="checkmark" size={20} color={colors.accent} /> : null}
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : picker.isError ? (
          <Text tone="danger" style={{ padding: spacing.lg }}>
            {picker.error.message}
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

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  hairline: { height: StyleSheet.hairlineWidth },
  row: { minHeight: minTap + 4, flexDirection: "row", alignItems: "center" },
  rowText: { flex: 1, gap: 2 },
});

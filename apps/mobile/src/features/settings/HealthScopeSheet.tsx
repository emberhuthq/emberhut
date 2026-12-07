import { ScrollView, StyleSheet, View } from "react-native";
import { useTheme } from "@/theme";
import { Button, Card, Icon, Sheet, Text } from "@/ui";
import { HEALTH_SCOPE_ITEMS, HEALTH_SCOPE_PRIVACY_NOTES, HEALTH_SCOPE_SUBTITLE, HEALTH_SCOPE_TITLE } from "./healthScope";

export interface HealthScopeSheetProps {
  visible: boolean;
  onContinue: () => void;
  onCancel: () => void;
}

/** One-time plain-English overview of Apple Health categories & read-only guarantees shown before OS permission. */
export function HealthScopeSheet({ visible, onContinue, onCancel }: HealthScopeSheetProps) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Sheet
      visible={visible}
      title={HEALTH_SCOPE_TITLE}
      onClose={onCancel}
      footer={
        <View style={{ gap: spacing.xs }}>
          <Button label="Continue to Apple Health" onPress={onContinue} block />
          <Button label="Not now" variant="plain" onPress={onCancel} />
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.sm }}>
        <Text variant="callout" tone="secondary">
          {HEALTH_SCOPE_SUBTITLE}
        </Text>
        <View style={{ gap: spacing.sm }}>
          {HEALTH_SCOPE_ITEMS.map((item) => (
            <View
              key={item.id}
              style={[
                styles.itemRow,
                {
                  backgroundColor: colors.surfaceRaised,
                  borderColor: colors.border,
                  borderRadius: radius.md,
                  padding: spacing.md,
                  gap: spacing.md,
                },
              ]}
            >
              <Icon name={item.icon} size={20} color={colors.accent} weight="duotone" />
              <View style={styles.fill}>
                <Text variant="callout" weight="600">
                  {item.title}
                </Text>
                <Text variant="footnote" tone="secondary">
                  {item.detail}
                </Text>
              </View>
            </View>
          ))}
        </View>
        <Card>
          {HEALTH_SCOPE_PRIVACY_NOTES.map((note) => (
            <View key={note} style={[styles.noteRow, { gap: spacing.sm }]}>
              <Icon name="shield-checkmark-outline" size={16} color={colors.done} weight="duotone" />
              <Text variant="footnote" tone="secondary" style={styles.fill}>
                {note}
              </Text>
            </View>
          ))}
        </Card>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  noteRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  fill: {
    flex: 1,
  },
});

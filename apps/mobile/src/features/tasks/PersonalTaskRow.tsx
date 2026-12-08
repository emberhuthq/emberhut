import { Pressable, StyleSheet, View } from "react-native";
import type { Issue } from "@/api";
import { minTap, useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { deadlinePill, effortOf } from "./personal";

export interface PersonalTaskRowProps {
  task: Issue;
  /** Its project's name and dot colour, when it has one. */
  project?: { name: string; color: string } | null;
  onOpen: () => void;
  /** The round checkbox: done, or (on a done task) back to do. */
  onToggle: () => void;
  /** The row's menu: Today, schedule, hand off. */
  onMenu: () => void;
  now?: Date;
}

/**
 * One of your own tasks: a round checkbox, its title, then its project (a dot and the name), its day as a small pill (warm
 * only when due today or late) and its effort (S, M, L). No owner badge: everything here is yours.
 */
export function PersonalTaskRow({ task, project, onOpen, onToggle, onMenu, now = new Date() }: PersonalTaskRowProps) {
  const { colors, radius, spacing } = useTheme();
  const done = task.status === "done";
  const pill = deadlinePill(task, now);
  const effort = effortOf(task);
  const meta = project || pill || effort;
  return (
    <Pressable
      testID={`personal-task-${task.id}`}
      onPress={onOpen}
      onLongPress={onMenu}
      accessibilityRole="button"
      accessibilityLabel={task.title}
      accessibilityHint="Opens the task"
      style={({ pressed }) => [
        styles.row,
        {
          gap: spacing.md,
          paddingLeft: spacing.lg,
          paddingRight: spacing.sm,
          paddingVertical: spacing.sm + 2,
          backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
        },
      ]}
    >
      <Pressable
        testID={`personal-task-check-${task.id}`}
        onPress={onToggle}
        hitSlop={10}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done }}
        accessibilityLabel={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
      >
        <Icon name={done ? "checkmark-circle" : "ellipse-outline"} size={22} color={done ? colors.textTertiary : colors.textSecondary} />
      </Pressable>
      <View style={styles.text}>
        <Text numberOfLines={2} tone={done ? "tertiary" : "primary"} style={done ? styles.struck : undefined}>
          {task.title}
        </Text>
        {meta ? (
          <View style={[styles.meta, { gap: spacing.sm }]}>
            {project ? (
              <View style={styles.project}>
                <View style={[styles.dot, { backgroundColor: project.color }]} />
                <Text variant="caption" tone="secondary" numberOfLines={1} style={styles.projectName}>
                  {project.name}
                </Text>
              </View>
            ) : null}
            {pill ? (
              <View
                testID={`personal-task-due-${task.id}`}
                accessibilityLabel={`Due ${pill.label}`}
                style={[
                  styles.pill,
                  {
                    borderRadius: radius.pill,
                    paddingHorizontal: spacing.sm,
                    backgroundColor: pill.tone === "warm" ? colors.statusWarningBg : colors.surfaceRaised,
                  },
                ]}
              >
                <Text
                  variant="caption"
                  weight="600"
                  style={{ color: pill.tone === "warm" ? colors.statusWarningText : colors.textSecondary }}
                >
                  {pill.label}
                </Text>
              </View>
            ) : null}
            {effort ? (
              <View
                accessibilityLabel={`Effort ${effort}`}
                style={[styles.effort, { borderRadius: radius.sm, borderColor: colors.borderDefault, paddingHorizontal: spacing.xs + 1 }]}
              >
                <Text variant="caption" weight="600" tone="secondary">
                  {effort}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      <Pressable
        testID={`personal-task-menu-${task.id}`}
        onPress={onMenu}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`More for ${task.title}`}
        style={styles.menu}
      >
        <Icon name="ellipsis-horizontal" size={18} color={colors.textTertiary} />
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: minTap, flexDirection: "row", alignItems: "center" },
  text: { flex: 1, gap: 4 },
  struck: { textDecorationLine: "line-through" },
  meta: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
  project: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 160 },
  projectName: { flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pill: { paddingVertical: 1 },
  effort: { borderWidth: StyleSheet.hairlineWidth, paddingVertical: 0 },
  menu: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
});

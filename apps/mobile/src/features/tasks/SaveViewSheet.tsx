import { useState } from "react";
import { ScrollView, View } from "react-native";
import type { TaskFilter, TaskSort, TaskView } from "@/api";
import { useTaskViewChange } from "@/state/queries";
import { useTheme } from "@/theme";
import { Icon, SectionHeading, Sheet, Text, TextField, Toggle } from "@/ui";
import { describeFilter, filterPills, type FilterLabels } from "./filters";

/**
 * The Save view sheet: a name, what it keeps (its pills and a "Shows …" sentence), whether it is pinned to the top of
 * Tasks, and that it is kept on the server for your other devices. With `renaming`, it renames that saved view. Mount
 * it as it opens.
 */
export function SaveViewSheet({
  filter,
  sort,
  labels,
  name: start,
  renaming,
  onSaved,
  onClose,
}: {
  filter: TaskFilter;
  sort: TaskSort | null;
  labels: FilterLabels;
  /** The name to start from. */
  name: string;
  renaming?: TaskView;
  onSaved: (view: TaskView) => void;
  onClose: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [name, setName] = useState(start);
  const [pinned, setPinned] = useState(renaming?.pinned ?? true);
  const change = useTaskViewChange();
  const busy = change.save.isPending || change.change.isPending;
  const error = change.save.error ?? change.change.error;
  const ready = name.trim() !== "" && name.trim().length <= 80 && !busy;
  const save = () => {
    if (!ready) return;
    if (renaming) {
      change.change.mutate({ id: renaming.id, patch: { name: name.trim(), pinned } }, { onSuccess: onSaved });
    } else {
      change.save.mutate({ name: name.trim(), filter, sort, pinned }, { onSuccess: onSaved });
    }
  };
  const pills = filterPills(filter, labels);
  return (
    <Sheet
      visible
      title={renaming ? "Rename view" : "Save view"}
      onClose={onClose}
      left={{ label: "Cancel", onPress: onClose }}
      right={{ label: busy ? "Saving…" : "Save", strong: true, disabled: !ready, onPress: save }}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.lg }}
      >
        <View style={{ gap: spacing.sm }}>
          <SectionHeading>Name</SectionHeading>
          <TextField
            value={name}
            onChangeText={setName}
            placeholder="Blocked this week"
            accessibilityLabel="The view's name"
            autoFocus
            maxLength={80}
            returnKeyType="done"
            onSubmitEditing={save}
            style={{ borderWidth: 1.5, borderColor: colors.accent }}
          />
        </View>
        <View style={{ gap: spacing.sm }}>
          <SectionHeading>It keeps</SectionHeading>
          {pills.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
              {pills.map((p) => (
                <View
                  key={p.key}
                  style={{
                    flexDirection: "row",
                    gap: spacing.xs,
                    borderRadius: radius.sm,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                    paddingHorizontal: spacing.sm,
                    paddingVertical: 3,
                  }}
                >
                  <Text variant="footnote" tone="secondary">
                    {p.name}
                  </Text>
                  <Text variant="footnote" weight="600">
                    {p.values}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          <Text variant="footnote" tone="secondary">
            {describeFilter(filter, sort, labels)}
          </Text>
        </View>
        <View style={{ gap: spacing.sm }}>
          <SectionHeading>Where</SectionHeading>
          <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, overflow: "hidden" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, paddingLeft: spacing.lg }}>
              <Icon name="pin-outline" size={20} color={colors.textSecondary} />
              <Text style={{ flex: 1 }}>Pin to the top of Tasks</Text>
              <Toggle value={pinned} onChange={setPinned} label="Pin to the top of Tasks" />
            </View>
            <View style={{ height: 1, backgroundColor: colors.border, marginLeft: spacing.lg }} />
            <View style={{ flexDirection: "row", gap: spacing.md, padding: spacing.md, paddingLeft: spacing.lg }}>
              <Icon name="cloud-outline" size={20} color={colors.textSecondary} />
              <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
                Synced: it shows on your other devices too, and you can change it from any of them.
              </Text>
            </View>
          </View>
        </View>
        {error ? (
          <Text variant="footnote" tone="danger">
            Not saved: {error.message}
          </Text>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

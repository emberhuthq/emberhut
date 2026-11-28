import { useState, type ReactNode } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import type { TaskFilter, TaskSort, TaskView } from "@/api";
import { useTaskQuery } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, PickChip, SectionHeading, Sheet, Text } from "@/ui";
import { emptyFilter, isBoardSort, isEmptyFilter, SORTS, toggleValue, valuesOf } from "./filters";

/**
 * The Filter sheet: the order at the top, then a section per facet with every value as a chip and its count (the
 * server's: what you'd get picking it, the other filters as they are). Zero greyed, picked ones filled with a check.
 * Nothing changes on screen until "Show N tasks"; "Save as view…" saves the picks under a name. Mount it as it opens:
 * it starts from `filter` and `sort`.
 */
export function FilterSheet({
  visible,
  filter,
  sort,
  saved,
  onShow,
  onSave,
  onOpenView,
  onClose,
}: {
  visible: boolean;
  filter: TaskFilter;
  sort: TaskSort | null;
  /** The saved views that aren't pinned, to open from here. */
  saved: readonly TaskView[];
  onShow: (filter: TaskFilter, sort: TaskSort | null) => void;
  onSave: (filter: TaskFilter, sort: TaskSort | null) => void;
  onOpenView: (view: TaskView) => void;
  onClose: () => void;
}) {
  const { spacing } = useTheme();
  // From what the list shows: the caller mounts the sheet as it opens.
  const [draft, setDraft] = useState(filter);
  const [order, setOrder] = useState<TaskSort | null>(sort);
  const answer = useTaskQuery({ filter: draft, sort: order, limit: 1 }, visible);
  const total = answer.data?.total;
  const show = () => onShow(draft, order);
  return (
    <Sheet
      visible={visible}
      title="Filter"
      onClose={onClose}
      left={{ label: "Clear", onPress: () => setDraft({ ...emptyFilter, text: "" }) }}
      right={{ label: "Done", strong: true, onPress: show }}
      footer={
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Button label="Save as view…" variant="secondary" block onPress={() => onSave(draft, order)} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label={total === undefined || isEmptyFilter(draft) ? "Show all" : `Show ${total} ${total === 1 ? "task" : "tasks"}`}
              block
              onPress={show}
            />
          </View>
        </View>
      }
    >
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.lg }}>
        <Group title="Sort by">
          {SORTS.map((s) => {
            const picked = s.value === "board" ? isBoardSort(order) : order === s.value;
            return (
              <PickChip
                key={s.value}
                label={s.label}
                selected={picked}
                check
                onPress={() => setOrder(s.value === "board" ? null : s.value)}
                accessibilityLabel={`Sort ${s.sentence}`}
              />
            );
          })}
        </Group>
        {saved.length > 0 ? (
          <Group title="Saved views">
            {saved.map((v) => (
              <PickChip
                key={v.id}
                label={v.name}
                count={v.count}
                icon="bookmark-outline"
                onPress={() => onOpenView(v)}
                accessibilityLabel={`Open the view ${v.name}, ${v.count}`}
              />
            ))}
          </Group>
        ) : null}
        {answer.data ? (
          answer.data.facets
            .filter((f) => f.values.length > 0)
            .map((f) => {
              const picked = valuesOf(draft, f.facet);
              return (
                <Group key={f.facet} title={f.label}>
                  {f.values.map((v) => {
                    const on = picked.includes(v.value);
                    const none = v.count === 0;
                    return (
                      <PickChip
                        key={v.value}
                        label={v.label}
                        count={v.count}
                        selected={on}
                        check
                        dim={none}
                        onPress={() => {
                          if (none && !on) return;
                          setDraft((d) => toggleValue(d, f.facet, v.value));
                        }}
                        accessibilityLabel={`${f.label}: ${v.label}, ${v.count} ${v.count === 1 ? "task" : "tasks"}`}
                      />
                    );
                  })}
                </Group>
              );
            })
        ) : answer.isError ? (
          <Text tone="secondary">Filters need a newer Emberhut on your server: {answer.error.message}</Text>
        ) : (
          <ActivityIndicator accessibilityLabel="Counting" />
        )}
      </ScrollView>
    </Sheet>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const { spacing } = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionHeading>{title}</SectionHeading>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>{children}</View>
    </View>
  );
}

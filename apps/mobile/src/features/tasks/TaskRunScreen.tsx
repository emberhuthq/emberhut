import { useLayoutEffect } from "react";
import { View } from "react-native";
import type { RootScreenProps } from "@/navigation/types";
import { useOpenSecondState, useTask } from "@/state/queries";
import { useTheme } from "@/theme";
import { Card, EmptyState, Loading, Markdown, Screen, SectionHeading, Text } from "@/ui";
import { runSheet } from "./runList";
import { timeline } from "./taskPage";

/**
 * A run of a task's that this server keeps no transcript of (an imported one, say): its state, account and times, how it
 * ended, what it was asked, its answer and its STATUS line, read-only.
 */
export function TaskRunScreen({ route, navigation }: RootScreenProps<"TaskRun">) {
  const { task: id, run: runId } = route.params;
  const { spacing } = useTheme();
  const state = useOpenSecondState();
  const page = useTask(id);
  const task = state.data?.issues?.find((t) => t.id === id) ?? page.data;
  const run = page.data ? timeline(page.data).find((r) => r.id === runId) : undefined;
  const sheet = task && run ? runSheet(run, task, page.data?.sessions ?? []) : null;
  const title = sheet?.title;
  useLayoutEffect(() => {
    if (title) navigation.setOptions({ title });
  }, [navigation, title]);
  if (!sheet) {
    if (page.isError || (page.data && !run))
      return <EmptyState icon="document-text-outline" title="Run not found" message="It is no longer on the task." />;
    return <Loading />;
  }
  return (
    <Screen scroll>
      <View style={{ gap: spacing.xs, paddingHorizontal: spacing.xs }}>
        <Text variant="callout" weight="600">
          {sheet.facts}
        </Text>
        {sheet.outcome ? (
          <Text variant="footnote" tone="secondary">
            {`How it ended: ${sheet.outcome}`}
          </Text>
        ) : null}
      </View>
      <View style={{ gap: spacing.sm }}>
        <SectionHeading>Asked</SectionHeading>
        <Card>
          <Text selectable tone={sheet.asked ? "primary" : "tertiary"}>
            {sheet.asked ?? "Not kept."}
          </Text>
        </Card>
      </View>
      <View style={{ gap: spacing.sm }}>
        <SectionHeading>Answer</SectionHeading>
        <Card>
          {sheet.answer ? <Markdown text={sheet.answer} /> : <Text tone="tertiary">No answer kept.</Text>}
          {sheet.status ? (
            <Text variant="footnote" tone="secondary">
              {sheet.status}
            </Text>
          ) : null}
        </Card>
      </View>
      <Text variant="footnote" tone="tertiary" style={{ paddingHorizontal: spacing.xs }}>
        {sheet.why}
      </Text>
    </Screen>
  );
}

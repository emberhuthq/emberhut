import { View } from "react-native";
import { inBackground } from "@/log";
import { useChooseTasksModel, useTasksModel } from "@/state/queries";
import { useProviderBadges } from "@/features/providers/useProviderBadges";
import { useTheme } from "@/theme";
import { ErrorState, Loading, Screen, Section, Text, usePullRefresh } from "@/ui";
import type { ModelRow } from "./model";
import { ModelRows } from "./ModelRows";
import { tasksModelChange, tasksModelRows } from "./tasksModel";

/**
 * Default tasks model: what coding tasks and sessions on your runners run on when they don't name a model. Each
 * runner's own default first, then the models; Gemini runs on the runner's ACP agent, with no Claude account.
 */
export function TasksModelScreen() {
  const { spacing } = useTheme();
  const model = useTasksModel();
  const choose = useChooseTasksModel();
  const badges = useProviderBadges();
  const pull = usePullRefresh(model.refetch);
  if (model.isPending) return <Loading />;
  if (model.isError)
    return <ErrorState message={model.error.message} onRetry={() => inBackground(model.refetch(), "TasksModel: refetch")} />;
  const pick = (row: ModelRow) => {
    const change = tasksModelChange(row);
    if (change) choose.mutate(change);
  };
  return (
    <Screen scroll {...pull}>
      <View style={{ gap: spacing.lg }}>
        <Section
          title="Coding tasks and sessions"
          subtitle="Used when a task or session doesn't name its own model. A task picks its own on its page."
        >
          <ModelRows
            rows={tasksModelRows(model.data, badges.descriptors)}
            onChoose={pick}
            busy={choose.isPending}
            badgeFor={(row) => (row.choice ? badges.forModel(row.choice.model, row.choice.provider) : undefined)}
          />
        </Section>
        {choose.isError ? (
          <Text variant="footnote" tone="danger">
            {choose.error.message}
          </Text>
        ) : null}
      </View>
    </Screen>
  );
}

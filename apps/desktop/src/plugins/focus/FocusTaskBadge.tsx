import { Badge } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useFocusSummary } from "./focusSummaryCache.ts";

/** Lazy `task.badge` pill rendering Focus stack status and weighted DAG progress for linked tasks. */
export function FocusTaskBadge({ context, events }: PluginSlotComponentProps) {
  const taskId = typeof context?.taskId === "number" ? context.taskId : null;
  const { summary } = useFocusSummary(events);

  if (taskId === null || !summary) {
    return null;
  }

  const frontier = summary.taskFrontiers.find((item) => item.taskId === taskId);
  if (!frontier) {
    return null;
  }

  const pct = Math.round(frontier.progress * 100);
  const tone = frontier.isActiveOnStack
    ? "accent"
    : frontier.blockedStepCount > 0
      ? "warn"
      : frontier.status === "completed"
        ? "success"
        : "neutral";

  const label = frontier.isActiveOnStack
    ? `Active Focus · ${pct}%`
    : frontier.blockedStepCount > 0
      ? `Focus Blocked (${frontier.blockedStepCount})`
      : `Focus · ${pct}%`;

  return (
    <Badge data-testid={`focus-task-badge-${taskId}`} tone={tone} variant="soft">
      {label}
    </Badge>
  );
}

export default FocusTaskBadge;

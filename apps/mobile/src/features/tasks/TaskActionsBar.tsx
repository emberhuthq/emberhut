import { useNavigation, type NavigationProp, type ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Decision, Issue } from "@/api";
import { answerLabel } from "@/features/needsYou/model";
import { useLiftToast } from "@/features/needsYou/UndoToast";
import type { RootStackParamList } from "@/navigation/types";
import { actionsStore } from "@/services";
import { useActions } from "@/state/hooks";
import { useTheme } from "@/theme";
import { ActionSheet, Button, type IconName } from "@/ui";
import { copyDraftFor } from "./copyDraft";
import { taskActions } from "./taskPage";
import type { ThreadState } from "./threadState";

/** After a tap the page goes back to the list, where the task leaves under the toast's Undo; a beat first, to see it. */
const leaveMs = 350;

/** Back to where you came from after an answer, a beat later; a page opened from a notification stays. */
export function leaveSoon(navigation: Pick<NavigationProp<ParamListBase>, "canGoBack" | "goBack">): void {
  setTimeout(() => navigation.canGoBack() && navigation.goBack(), leaveMs);
}

/**
 * The task's one main action, pinned under the page and chosen by its one state: Stop while it runs, the first answer (the
 * rest beside it) or Mark done while it waits, Mark done when it's ready, Reopen once done, Unarchive when archived. The rest
 * (Not now on your own, Archive, Edit brief, Run on device, Talk) sits behind "…".
 */
export function TaskActionsBar({
  task,
  issues,
  decision,
  answersInPage,
  state,
  onStop,
  onMore,
}: {
  task: Issue;
  issues: Issue[];
  decision: Decision | null;
  answersInPage: boolean;
  state: ThreadState;
  onStop: () => void;
  onMore: () => void;
}) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const plan = taskActions(task, issues, answersInPage);
  const sending = useActions((s) => s.sending.has(task.id) || s.sending.has(plan.target));
  // Held for its undo window or on its way: an Undo or a refusal gives the buttons back, as in the reference client.
  const tapped = useActions((s) => s.gone.has(task.id) || s.gone.has(plan.target));
  const [more, setMore] = useState(false);
  const lift = useLiftToast();
  const act = (run: () => void) => {
    run();
    leaveSoon(navigation);
  };
  const answer = (choice: string) =>
    act(() => {
      copyDraftFor(choice, decision);
      actionsStore.getState().decide(plan.target, choice);
    });
  const primary = ((): { label: string; icon?: IconName; run: () => void; quiet?: boolean } | null => {
    if (task.status === "canceled") return { label: "Unarchive", run: () => act(() => actionsStore.getState().unarchive(task.id)) };
    switch (state) {
      case "running":
        return { label: "Stop", icon: "stop-circle-outline", run: onStop, quiet: true };
      case "done":
        return { label: "Reopen", run: () => act(() => actionsStore.getState().markDone(task.id, false)), quiet: true };
      case "waiting": {
        const p = plan.primary;
        if (p?.kind === "answer") return { label: answerLabel(p.choice), run: () => answer(p.choice) };
        if (p?.kind === "didIt") return { label: "I did it", run: () => act(() => actionsStore.getState().decide(plan.target, "Done")) };
        if (answersInPage) return null;
        return { label: "Mark done", run: () => act(() => actionsStore.getState().markDone(task.id)) };
      }
      default:
        return { label: "Mark done", run: () => act(() => actionsStore.getState().markDone(task.id)) };
    }
  })();
  const others = state === "waiting" ? plan.others : [];
  return (
    <View
      testID="thread-actions"
      onLayout={(e) => lift(e.nativeEvent.layout.height)}
      style={[
        styles.bar,
        {
          gap: spacing.sm,
          padding: spacing.md,
          paddingBottom: insets.bottom + spacing.sm,
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
        },
      ]}
    >
      <View style={[styles.row, { gap: spacing.sm }]}>
        {primary ? (
          <View style={styles.wide}>
            <Button
              label={primary.label}
              icon={primary.icon}
              variant={primary.quiet ? "secondary" : "primary"}
              onPress={primary.run}
              loading={sending}
              disabled={tapped}
              block
            />
          </View>
        ) : (
          <View style={styles.wide} />
        )}
        {others.length === 1 ? (
          <Grow>
            <Button label={answerLabel(others[0]!)} variant="secondary" onPress={() => answer(others[0]!)} disabled={tapped} block />
          </Grow>
        ) : others.length > 1 ? (
          <Grow>
            <Button
              label="More"
              variant="secondary"
              onPress={() => setMore(true)}
              disabled={tapped}
              accessibilityLabel="Other answers"
              block
            />
          </Grow>
        ) : null}
        <Button label="…" variant="secondary" onPress={onMore} accessibilityLabel="More actions" />
      </View>
      <ActionSheet
        visible={more}
        title="Other answers"
        actions={others.map((choice) => ({ label: answerLabel(choice), onPress: () => answer(choice) }))}
        onClose={() => setMore(false)}
      />
    </View>
  );
}

function Grow({ children }: { children: ReactNode }) {
  return <View style={styles.grow}>{children}</View>;
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: "row" },
  grow: { flex: 1 },
  wide: { flex: 2 },
});

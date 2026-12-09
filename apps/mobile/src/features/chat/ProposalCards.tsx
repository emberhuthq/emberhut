import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { TaskProposal } from "@/api";
import { inBackground } from "@/log";
import { api } from "@/services";
import { queryKeys } from "@/state/query";
import { useTheme } from "@/theme";
import { Button, Icon, Text } from "@/ui";
import { proposalLabel, proposalLine } from "./proposals";

type Action = "start" | "dismiss";

export interface ProposalCardsProps {
  room: number;
  proposals: readonly TaskProposal[];
  onOpenThread?: (room: number) => void;
}

/**
 * The tasks the assistant proposed under an answer: a quiet card with Not now and Start. Start morphs it in place into
 * "Started · View thread"; Not now folds it to a muted "Skipped" line. Neither asks anything elsewhere.
 */
export function ProposalCards({ room, proposals, onOpenThread }: ProposalCardsProps) {
  const { colors, radius, spacing } = useTheme();
  const client = useQueryClient();
  const [settled, setSettled] = useState<Record<number, TaskProposal>>({});
  const [busy, setBusy] = useState<{ id: number; action: Action } | null>(null);

  const settle = (proposal: TaskProposal, action: Action) => {
    if (busy) return;
    setBusy({ id: proposal.id, action });
    api.chat
      .settleProposal(room, proposal.id, action)
      .then((reply) => {
        setSettled((cur) => ({ ...cur, [proposal.id]: reply.proposal }));
        inBackground(client.invalidateQueries({ queryKey: queryKeys.allStates }), "ProposalCards: invalidateQueries");
      })
      .catch(() => undefined)
      .finally(() => setBusy(null));
  };

  return (
    <View style={[styles.column, { gap: spacing.sm }]}>
      {proposals.map((given) => {
        const p = settled[given.id] ?? given;
        if (p.state === "dismissed") {
          return (
            <Text key={p.id} testID={`proposal-${p.id}`} variant="footnote" tone="tertiary" numberOfLines={1}>
              {`Skipped · ${p.title}`}
            </Text>
          );
        }
        const thread = p.threadRoom;
        return (
          <View
            key={p.id}
            testID={`proposal-${p.id}`}
            style={[
              styles.card,
              { gap: 2, padding: spacing.md, borderRadius: radius.md, borderColor: colors.border, backgroundColor: colors.surface },
            ]}
          >
            <Text variant="caption" tone="tertiary" weight="600" style={styles.label}>
              {proposalLabel(p)}
            </Text>
            <Text variant="headline" numberOfLines={2}>
              {p.title}
            </Text>
            <Text variant="footnote" tone="secondary" numberOfLines={1}>
              {proposalLine(p)}
            </Text>
            {p.state === "started" ? (
              <Pressable
                testID={`proposal-view-${p.id}`}
                disabled={typeof thread !== "number" || !onOpenThread}
                onPress={() => typeof thread === "number" && onOpenThread?.(thread)}
                accessibilityRole="button"
                accessibilityHint="Opens the task's thread"
                style={({ pressed }) => [styles.row, { gap: spacing.xs, paddingTop: spacing.sm, opacity: pressed ? 0.7 : 1 }]}
              >
                <Icon name="checkmark" size={14} color={colors.done} />
                <Text variant="footnote" tone="secondary">
                  {`Started${p.taskKey ? ` · ${p.taskKey}` : ""} ·`}
                </Text>
                <Text variant="footnote" weight="600">
                  View thread
                </Text>
                <Icon name="arrow-forward" size={13} color={colors.text} />
              </Pressable>
            ) : (
              <View style={[styles.row, styles.actions, { gap: spacing.sm, paddingTop: spacing.xs }]}>
                <Button label="Not now" variant="plain" disabled={busy?.id === p.id} onPress={() => settle(p, "dismiss")} />
                <Button
                  label="Start"
                  variant="secondary"
                  loading={busy?.id === p.id && busy.action === "start"}
                  onPress={() => settle(p, "start")}
                />
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { alignSelf: "stretch" },
  card: { borderWidth: StyleSheet.hairlineWidth },
  label: { letterSpacing: 0.6 },
  row: { flexDirection: "row", alignItems: "center" },
  actions: { justifyContent: "flex-end" },
});

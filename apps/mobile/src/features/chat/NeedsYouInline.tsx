import * as Haptics from "expo-haptics";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import type { AgentRow, Approval } from "@/api";
import { decideOn } from "@/features/approvals/decision";
import { agentName, approveQuestion, decisionFailure, visible } from "@/features/approvals/model";
import { useDecision } from "@/features/approvals/useDecision";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { approvalNeedsFullReview, needsYouCardSurface } from "./agentSurfaces";

export interface NeedsYouInlineProps {
  approval: Approval;
  agents?: readonly AgentRow[];
  /** Opens the whole request (money, credentials, files, or a tap on the card). */
  onReview: (id: number) => void;
}

/**
 * The inline "Needs you" card above the composer, as on the desktop: an amber-dot eyebrow, what it would do, Reject and
 * Approve pills, and "or reply to change anything". Approve still asks once (as the request screen does) and sends the
 * payload hash on screen; money, credentials and files open the whole request instead. Answered, it folds to one row.
 */
export function NeedsYouInline({ approval, agents = [], onReview }: NeedsYouInlineProps) {
  const { colors, radius, borderWidth } = useTheme();
  const decision = useDecision(approval.id);
  // Folded only once the server took the answer: a refused one (changed meanwhile, gone) stays open and says why.
  const answered = decision.data?.state === "approved" ? "approved" : decision.data?.state === "rejected" ? "rejected" : null;
  const failure = decision.isError ? decisionFailure(decision.error).message : null;
  const review = approvalNeedsFullReview(approval);
  const busy = decision.isPending;

  if (answered) {
    return (
      <View testID="needs-you-resolved" style={[styles.resolved, { backgroundColor: colors.surfaceL3, borderRadius: radius.md }]}>
        <Icon
          name={answered === "approved" ? "checkmark-circle" : "close-circle-outline"}
          size={18}
          color={answered === "approved" ? colors.done : colors.textTertiary}
        />
        <Text variant="caption" tone="secondary" weight="600" style={styles.overline}>
          {answered === "approved" ? "Approved · just now" : "Rejected · just now"}
        </Text>
      </View>
    );
  }

  const approve = () => {
    if (review) {
      onReview(approval.id);
      return;
    }
    if (!decision.turn.take()) return;
    const { title, message } = approveQuestion(approval, [...agents]);
    Alert.alert(
      title,
      message,
      [
        { text: "Cancel", style: "cancel", onPress: () => decision.turn.release() },
        {
          text: "Approve",
          onPress: () => {
            inBackground(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success), "NeedsYouInline: haptics");
            decision.send(decideOn(approval, "approve"), true);
          },
        },
      ],
      { cancelable: true, onDismiss: () => decision.turn.release() },
    );
  };
  const reject = () => {
    decision.send(decideOn(approval, "reject"));
  };

  const who = agentName(approval, [...agents]);
  const context = [who, visible(approval.target)].filter(Boolean).join(" · ");

  return (
    <View testID="needs-you-card" style={needsYouCardSurface(colors, radius, borderWidth)}>
      <Pressable onPress={() => onReview(approval.id)} accessibilityRole="button" accessibilityHint="Opens the whole request">
        <View style={styles.eyebrow}>
          <View style={[styles.dot, { backgroundColor: colors.statusWarning }]} />
          <Text variant="caption" tone="tertiary" weight="600" style={styles.overline}>
            Needs you
          </Text>
        </View>
        <Text variant="chat" weight="500" numberOfLines={2}>
          {visible(approval.summary || approval.target)}
        </Text>
        {context ? (
          <Text variant="footnote" tone="secondary" numberOfLines={2}>
            {context}
          </Text>
        ) : null}
      </Pressable>
      {failure ? (
        <Text variant="footnote" tone="danger">
          {failure}
        </Text>
      ) : null}
      <View style={styles.footer}>
        <Text variant="caption" tone="tertiary" style={styles.hint}>
          or reply to change anything
        </Text>
        <Pressable
          testID="needs-you-reject"
          disabled={busy}
          onPress={reject}
          accessibilityRole="button"
          accessibilityLabel="Reject"
          style={({ pressed }) => [styles.pill, { borderColor: colors.border, opacity: pressed || busy ? 0.6 : 1 }, styles.outline]}
        >
          <Text variant="footnote" weight="600">
            Reject
          </Text>
        </Pressable>
        <Pressable
          testID={review ? "needs-you-review" : "needs-you-approve"}
          disabled={busy}
          onPress={approve}
          accessibilityRole="button"
          accessibilityLabel={review ? "Review the request" : "Approve"}
          style={({ pressed }) => [styles.pill, { backgroundColor: colors.text, opacity: pressed || busy ? 0.7 : 1 }]}
        >
          <Text variant="footnote" weight="600" style={{ color: colors.background }}>
            {review ? "Review" : "Approve"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  eyebrow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  overline: { textTransform: "uppercase", letterSpacing: 0.6 },
  footer: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
  hint: { flex: 1 },
  pill: { height: 32, paddingHorizontal: 14, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  outline: { borderWidth: 1 },
  resolved: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
});

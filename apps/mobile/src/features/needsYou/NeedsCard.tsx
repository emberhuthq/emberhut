import * as Clipboard from "expo-clipboard";
import { useNavigation } from "@react-navigation/native";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { ApprovalDecision, DecisionChoice, EmberhutState } from "@/api";
import { afterAnswer } from "@/features/approvals/decision";
import { amountText, decisionFailure, fileLine, kindName, shortHash } from "@/features/approvals/model";
import { ServerImage } from "@/features/files/ServerImage";
import { copyDraftFor } from "@/features/tasks/copyDraft";
import { DeadlineChip } from "@/features/tasks/DeadlineChip";
import { parseInstant, relative } from "@/format/time";
import { inBackground } from "@/log";
import { openTask, resolveThreadRoom } from "@/navigation/openTask";
import { actionsStore, api, prefsStore } from "@/services";
import { queryKeys } from "@/state/query";
import { minTap, monoFont, useTheme } from "@/theme";
import { ActionSheet, Button, Chip, Icon, Text, type SheetAction } from "@/ui";
import { HoldToConfirmButton } from "./HoldToConfirmButton";
import {
  answerLabel,
  askText,
  consequencePreview,
  evidenceDetails,
  gateMeta,
  type ApprovalNeedsItem,
  type NeedsItem,
  type TaskNeedsItem,
} from "./model";
import type { ResolvedDecisionEntry } from "./store";

export interface NeedsCardProps {
  item: NeedsItem;
  agentName: string;
  stateData?: EmberhutState | null;
  showProject?: boolean;
  tierDeadline?: boolean;
  focusMode?: boolean;
  onResolved?: (projectKey: string, entry: ResolvedDecisionEntry) => void;
  onSkip?: () => void;
}

/**
 * Thumb-reach 20-second Decision Card implementing the 4 Typed Decision Gates (Approve, Choose, Take Over, Verify),
 * 3 Risk Tiers (reversible Undo toast, Consequence Preview, and 1.2s press-and-hold confirmation on Tier 3 items),
 * and Progressive Disclosure for evidence and run details.
 */
export function NeedsCard({
  item,
  agentName,
  stateData = null,
  showProject = true,
  tierDeadline = false,
  focusMode = false,
  onResolved,
  onSkip,
}: NeedsCardProps) {
  const { colors, radius, spacing } = useTheme();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const defaultChoice =
    item.kind === "task" && item.choiceDecision?.recommend != null && item.choiceDecision.recommend >= 0
      ? item.choiceDecision.recommend
      : 0;
  const [selectedChoice, setSelectedChoice] = useState(defaultChoice);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [sheet, setSheet] = useState<"answers" | "later" | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const meta = gateMeta(item.gate);
  const isTier3 = item.tier === 3;
  const asked = parseInstant(item.askedAt);
  const evidence = evidenceDetails(item);
  const consequence = consequencePreview(item, selectedChoice, agentName);

  const openTarget = () => {
    if (item.kind === "approval") {
      navigation.navigate("Approval", { id: item.approval.id });
      return;
    }
    const taskId = item.row.task;
    if (taskId == null) return;
    const threadRoom = resolveThreadRoom(stateData ?? undefined, taskId, item.issue?.threadRoom);
    openTask(navigation, prefsStore.getState().setRoom, taskId, threadRoom);
  };

  const confirmTaskChoice = (choice: string) => {
    if (item.kind !== "task") return;
    const targetId = item.answers?.task ?? item.targetIssue?.id ?? item.row.task;
    if (targetId == null) return;
    const decision = item.choiceDecision ?? item.answers?.decision ?? item.targetIssue?.decision ?? null;
    copyDraftFor(choice, decision);
    actionsStore.getState().decide(targetId, choice);
    onResolved?.(item.projectKey, {
      itemKey: item.itemKey,
      taskId: targetId,
      keyLabel: item.keyLabel,
      headline: item.headline,
      outcome: answerLabel(choice),
      gate: item.gate,
    });
  };

  const deferTaskLater = () => {
    if (item.kind !== "task" || item.row.task == null) return;
    const taskId = item.row.task;
    actionsStore.getState().later(taskId);
    onResolved?.(item.projectKey, {
      itemKey: item.itemKey,
      taskId,
      keyLabel: item.keyLabel,
      headline: item.headline,
      outcome: "Moved to next week",
      gate: item.gate,
    });
  };

  const sendApproval = (decision: ApprovalDecision) => {
    if (item.kind !== "approval" || approvalBusy) return;
    setApprovalBusy(true);
    setApprovalError(null);
    const { approval } = item;
    inBackground(
      (async () => {
        try {
          const updated = await api.approvals.decide(approval.id, decision, approval.payloadHash);
          const after = afterAnswer(approval.id, { ok: updated });
          if (after.set) queryClient.setQueryData(queryKeys.approval(approval.id), after.set);
          for (const queryKey of after.invalidate) {
            inBackground(queryClient.invalidateQueries({ queryKey }), "NeedsCard: invalidateQueries");
          }
          onResolved?.(item.projectKey, {
            itemKey: item.itemKey,
            taskId: approval.task ?? null,
            keyLabel: item.keyLabel,
            headline: item.headline,
            outcome: decision === "approve" ? (isTier3 ? "Authorized via 1.2s hold" : "Approved") : "Rejected",
            gate: item.gate,
          });
        } catch (error) {
          setApprovalError(decisionFailure(error).message);
          for (const queryKey of afterAnswer(approval.id, { error }).invalidate) {
            inBackground(queryClient.invalidateQueries({ queryKey }), "NeedsCard: invalidateAfterError");
          }
        } finally {
          setApprovalBusy(false);
        }
      })(),
      "NeedsCard: approvalDecision",
    );
  };

  const laterActions: SheetAction[] =
    item.kind === "task" && item.row.task != null
      ? [
          { label: "Not now: next week", icon: "moon-outline", onPress: deferTaskLater },
          {
            label: "Archive: put it away for good",
            icon: "archive-outline",
            onPress: () => {
              const taskId = item.row.task!;
              actionsStore.getState().archive(taskId);
              onResolved?.(item.projectKey, {
                itemKey: item.itemKey,
                taskId,
                keyLabel: item.keyLabel,
                headline: item.headline,
                outcome: "Archived",
                gate: item.gate,
              });
            },
          },
        ]
      : [];

  const borderColor = isTier3 ? `${colors.danger}88` : item.blocking ? `${colors.needsYou}77` : colors.border;

  return (
    <View
      testID={`needs-card-${item.itemKey}`}
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          borderColor,
        },
      ]}
    >
      {isTier3 ? (
        <View
          style={[
            styles.tier3Banner,
            {
              backgroundColor: `${colors.danger}1A`,
              borderBottomColor: `${colors.danger}33`,
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.xs + 2,
              gap: spacing.xs,
            },
          ]}
        >
          <Icon name="alert-circle" size={14} color={colors.danger} />
          <Text variant="caption" weight="700" tone="danger" style={styles.flex} numberOfLines={1}>
            Tier 3 · High-stakes action (1.2s hold required)
          </Text>
        </View>
      ) : null}

      <Pressable
        onPress={openTarget}
        onLongPress={laterActions.length > 0 ? () => setSheet("later") : undefined}
        accessibilityRole="button"
        accessibilityLabel={`${meta.short}: ${item.headline}`}
        accessibilityHint="Opens full details"
        style={({ pressed }) => [{ padding: spacing.lg, gap: spacing.sm, opacity: pressed ? 0.9 : 1 }]}
      >
        <View style={[styles.metaRow, { gap: spacing.xs }]}>
          <View style={[styles.metaChips, { gap: spacing.xs }]}>
            {item.blocking ? <Chip label={`Blocking ${agentName}`} tone="warning" strong /> : null}
            <Chip label={focusMode ? meta.full : meta.short} tone={meta.tone} icon={meta.icon} />
            {isTier3 ? <Chip label="Hold 1.2s" tone="danger" icon="lock-closed" /> : null}
          </View>
          {item.kind === "task" ? (
            <DeadlineChip day={item.decideBy} hard={item.row.hardBy === true} decide tier={tierDeadline} />
          ) : asked ? (
            <Text variant="caption" tone="tertiary">
              {relative(asked)}
            </Text>
          ) : null}
        </View>

        <Text variant="caption" tone="tertiary" numberOfLines={1} style={styles.tnums}>
          {[
            item.keyLabel,
            showProject ? item.projectName : null,
            item.stale ? "may be outdated" : asked ? `asked ${relative(asked)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>

        <Text variant="headline" weight="700" numberOfLines={focusMode ? 4 : 3}>
          {item.headline}
        </Text>

        {item.whyNow ? (
          <Text variant="callout" tone="secondary" numberOfLines={focusMode ? 4 : 3}>
            {item.whyNow}
          </Text>
        ) : null}
      </Pressable>

      <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.sm }}>
        <GateBody
          item={item}
          agentName={agentName}
          selectedChoice={selectedChoice}
          onSelectChoice={setSelectedChoice}
          copiedDraft={copiedDraft}
          onCopyDraft={(draft) => {
            inBackground(
              Clipboard.setStringAsync(draft).then(() => setCopiedDraft(true)),
              "NeedsCard: copyDraft",
            );
          }}
        />

        {consequence ? (
          <View
            style={[
              styles.consequence,
              {
                gap: spacing.xs,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.sm,
                borderRadius: radius.sm,
                backgroundColor: colors.surfaceRaised,
                borderColor: colors.border,
              },
            ]}
          >
            <Icon name="time-outline" size={14} color={colors.textSecondary} />
            <View style={styles.flex}>
              <Text variant="footnote" weight="500" numberOfLines={2}>
                {consequence.primary}
              </Text>
              {consequence.note ? (
                <Text variant="caption" tone="tertiary" numberOfLines={2}>
                  {consequence.note}
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}

        {approvalError ? (
          <Text variant="footnote" tone="danger" accessibilityRole="alert">
            {approvalError}
          </Text>
        ) : null}

        {item.kind === "task" ? (
          <TaskActionDock
            item={item}
            selectedChoice={selectedChoice}
            focusMode={focusMode}
            onConfirm={confirmTaskChoice}
            onLater={item.row.task != null ? deferTaskLater : undefined}
            onMore={() => setSheet("answers")}
            onOpen={openTarget}
            onSkip={onSkip}
          />
        ) : (
          <ApprovalActionDock
            item={item}
            busy={approvalBusy}
            focusMode={focusMode}
            onApprove={() => sendApproval("approve")}
            onReject={() => sendApproval("reject")}
            onOpen={openTarget}
            onSkip={onSkip}
          />
        )}

        {evidence.length > 0 ? (
          <View style={{ gap: spacing.xs }}>
            <Pressable
              testID={`evidence-toggle-${item.itemKey}`}
              onPress={() => setEvidenceOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityState={{ expanded: evidenceOpen }}
              accessibilityLabel={`${evidenceOpen ? "Hide" : "Show"} evidence and details (${evidence.length})`}
              style={[
                styles.evidenceToggle,
                {
                  borderRadius: radius.sm,
                  borderColor: colors.border,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.xs + 2,
                },
              ]}
            >
              <Text variant="footnote" tone="secondary" weight="500">
                {evidenceOpen ? "Hide" : "Show"} evidence & details ({evidence.length})
              </Text>
              <Icon name={evidenceOpen ? "chevron-down" : "chevron-forward"} size={14} color={colors.textSecondary} />
            </Pressable>
            {evidenceOpen ? (
              <View
                testID={`evidence-drawer-${item.itemKey}`}
                style={[
                  styles.evidenceDrawer,
                  {
                    borderRadius: radius.md,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                    padding: spacing.md,
                    gap: spacing.sm,
                  },
                ]}
              >
                {evidence.map((sec) => (
                  <View key={sec.title} style={{ gap: 2 }}>
                    <Text variant="caption" weight="700" tone="tertiary" style={styles.upper}>
                      {sec.title}
                    </Text>
                    {sec.lines.map((line, i) => (
                      <Text
                        key={`${sec.title}-${i}`}
                        variant="footnote"
                        tone="secondary"
                        selectable
                        style={sec.mono ? styles.mono : undefined}
                      >
                        {line}
                      </Text>
                    ))}
                  </View>
                ))}
                <Button label={item.kind === "approval" ? "Open full approval" : "Open full task"} variant="plain" onPress={openTarget} />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {sheet && item.kind === "task" ? (
        <ActionSheet
          visible
          title={item.headline}
          actions={
            sheet === "later"
              ? laterActions
              : (item.answers?.options.slice(1) ?? []).map((opt) => ({
                  label: answerLabel(opt),
                  onPress: () => confirmTaskChoice(opt),
                }))
          }
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
}

function GateBody({
  item,
  agentName,
  selectedChoice,
  onSelectChoice,
  copiedDraft,
  onCopyDraft,
}: {
  item: NeedsItem;
  agentName: string;
  selectedChoice: number;
  onSelectChoice: (index: number) => void;
  copiedDraft: boolean;
  onCopyDraft: (draft: string) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const decision = item.kind === "task" ? (item.choiceDecision ?? item.answers?.decision ?? item.targetIssue?.decision ?? null) : null;
  const parsedAsk = decision ? askText(decision) : null;
  const draft = item.kind === "approval" ? item.approval.text?.trim() || null : parsedAsk?.draft?.trim() || null;

  if (item.gate === "choose" && item.kind === "task" && decision) {
    const rich = decision.choices ?? [];
    const options = rich.length > 0 ? rich : decision.options.map((label): DecisionChoice => ({ label }));
    const artifacts = item.targetIssue?.artifacts ?? item.issue?.artifacts ?? [];
    if (options.length === 0) return null;
    return (
      <View style={{ gap: spacing.xs }}>
        {options.map((choice, idx) => {
          const picked = selectedChoice === idx;
          const isRec = decision.recommend === idx;
          const title = choice.title ?? answerLabel(choice.label);
          const why = choice.why?.trim() || decision.notes?.[idx]?.trim() || null;
          const fields = (choice.fields ?? []).slice(0, 2);
          const media = (choice.media ?? []).flatMap((id) => artifacts.filter((a) => a.id === id));
          return (
            <Pressable
              key={`${choice.label}-${idx}`}
              testID={`choice-option-${item.itemKey}-${idx}`}
              onPress={() => onSelectChoice(idx)}
              accessibilityRole="radio"
              accessibilityState={{ selected: picked }}
              accessibilityLabel={`${title}${isRec ? ", Recommended" : ""}`}
              style={({ pressed }) => [
                styles.choiceCard,
                {
                  borderRadius: radius.md,
                  borderColor: picked ? colors.accent : colors.border,
                  backgroundColor: picked ? colors.accentSoft : colors.background,
                  padding: spacing.md,
                  gap: spacing.xs,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <View style={[styles.rowBetween, { gap: spacing.xs }]}>
                <View style={[styles.rowLeft, { gap: spacing.xs }]}>
                  <Icon
                    name={picked ? "radio-button-on" : "radio-button-off"}
                    size={16}
                    color={picked ? colors.accent : colors.textTertiary}
                  />
                  <Text variant="callout" weight="600" style={styles.flex} numberOfLines={2}>
                    {title}
                  </Text>
                </View>
                {isRec ? <Chip label="Recommended" tone="needsYou" strong icon="sparkles-outline" /> : null}
              </View>
              {fields.length > 0 ? (
                <View style={{ gap: 2, paddingLeft: 22 }}>
                  {fields.map((f) => (
                    <Text key={f.k} variant="caption" tone="secondary" numberOfLines={1}>
                      {f.k}: {f.v}
                    </Text>
                  ))}
                </View>
              ) : null}
              {why ? (
                <Text variant="footnote" tone="secondary" style={{ paddingLeft: 22 }} numberOfLines={2}>
                  {why}
                </Text>
              ) : null}
              {media.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs, paddingLeft: 22 }}>
                  {media.map((a) => (
                    <ServerImage
                      key={a.id}
                      path={a.thumb ?? a.url}
                      style={{ width: 88, height: 56, borderRadius: radius.sm }}
                      accessibilityLabel={a.caption ?? a.name}
                    />
                  ))}
                </ScrollView>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (item.gate === "approve" && item.tier === 3) {
    const rows =
      item.kind === "approval"
        ? [
            { k: "Target", v: item.approval.target, mono: false },
            { k: "Action", v: kindName(item.approval.kind), mono: false },
            ...(item.approval.amountCents != null
              ? [{ k: "Amount", v: amountText(item.approval.amountCents, item.currency), mono: false }]
              : []),
            { k: "Payload SHA", v: shortHash(item.approval.payloadHash), mono: true },
          ]
        : [
            { k: "Task", v: item.row.title, mono: false },
            { k: "Safeguard", v: "Irreversible or paid · hold 1.2s", mono: false },
          ];
    return (
      <View
        style={[
          styles.impactTable,
          {
            borderRadius: radius.md,
            borderColor: `${colors.danger}44`,
            backgroundColor: colors.background,
          },
        ]}
      >
        {rows.map((r, i) => (
          <View
            key={r.k}
            style={[
              styles.impactRow,
              {
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.xs + 2,
                borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: colors.border,
              },
            ]}
          >
            <Text variant="caption" tone="tertiary" style={styles.impactKey}>
              {r.k}
            </Text>
            <Text variant="footnote" weight="500" style={[styles.flex, r.mono ? styles.mono : undefined]} numberOfLines={2}>
              {r.v}
            </Text>
          </View>
        ))}
      </View>
    );
  }

  if (item.gate === "handoff") {
    const staged = decision?.brief ?? [];
    return (
      <View
        style={[
          styles.box,
          {
            borderRadius: radius.md,
            borderColor: colors.border,
            backgroundColor: colors.background,
            padding: spacing.md,
            gap: spacing.xs,
          },
        ]}
      >
        {staged.map((line, i) => (
          <View key={i} style={[styles.rowLeft, { gap: spacing.xs }]}>
            <Icon name="checkmark-circle" size={14} color={colors.done} />
            <Text variant="footnote" style={styles.flex} numberOfLines={2}>
              {line}
            </Text>
          </View>
        ))}
        <View style={[styles.rowLeft, { gap: spacing.xs }]}>
          <Icon name="lock-closed" size={14} color={colors.warning} />
          <Text variant="footnote" tone="secondary" style={styles.flex} numberOfLines={3}>
            {decision?.context?.trim() || `Only you can complete this step — ${agentName} pauses here until you take over and hand back.`}
          </Text>
        </View>
      </View>
    );
  }

  if (item.gate === "verify") {
    const xPost = item.kind === "task" ? item.row.reply?.x : undefined;
    const files = item.kind === "approval" ? (item.approval.files ?? []) : [];
    return (
      <View style={{ gap: spacing.xs }}>
        <View style={[styles.rowLeft, { gap: spacing.xs, flexWrap: "wrap" }]}>
          {item.kind === "approval" ? (
            <Chip label="SHA-256 bound" tone="done" icon="shield-checkmark-outline" />
          ) : item.stale ? (
            <Chip label="May be outdated" tone="warning" icon="alert-circle-outline" />
          ) : (
            <Chip label="Ready to verify" tone="done" icon="shield-checkmark-outline" />
          )}
          {files.length > 0 ? <Chip label={`${files.length} file${files.length === 1 ? "" : "s"}`} tone="muted" /> : null}
        </View>
        {draft ? (
          <DraftPreviewBox label={`Drafted by ${agentName}`} text={draft} copied={copiedDraft} onCopy={() => onCopyDraft(draft)} />
        ) : xPost?.post_text ? (
          <View
            style={[
              styles.box,
              { borderRadius: radius.md, borderColor: colors.border, backgroundColor: colors.background, padding: spacing.md },
            ]}
          >
            <Text variant="footnote" tone="secondary" numberOfLines={4}>
              {xPost.post_text}
            </Text>
          </View>
        ) : files.length > 0 ? (
          <View
            style={[
              styles.box,
              { borderRadius: radius.md, borderColor: colors.border, backgroundColor: colors.background, padding: spacing.md, gap: 2 },
            ]}
          >
            {files.slice(0, 3).map((f) => (
              <Text key={`${f.sha256}:${f.name}`} variant="caption" tone="secondary" style={styles.mono} numberOfLines={1}>
                {fileLine(f)}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  if (draft) {
    return <DraftPreviewBox label={`Drafted by ${agentName}`} text={draft} copied={copiedDraft} onCopy={() => onCopyDraft(draft)} />;
  }

  return null;
}

function DraftPreviewBox({ label, text, copied, onCopy }: { label: string; text: string; copied: boolean; onCopy: () => void }) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View
      style={[
        styles.box,
        {
          borderRadius: radius.md,
          borderColor: `${colors.accent}44`,
          backgroundColor: colors.accentSoft,
          padding: spacing.md,
          gap: spacing.xs,
        },
      ]}
    >
      <View style={styles.rowBetween}>
        <Text variant="caption" weight="700" tone="accent">
          {label}
        </Text>
        <Pressable onPress={onCopy} hitSlop={8} accessibilityRole="button" accessibilityLabel="Copy draft text">
          <Text variant="caption" weight="600" tone="accent">
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
      </View>
      <Text variant="callout" selectable numberOfLines={6}>
        {text}
      </Text>
    </View>
  );
}

function TaskActionDock({
  item,
  selectedChoice,
  focusMode,
  onConfirm,
  onLater,
  onMore,
  onOpen,
  onSkip,
}: {
  item: TaskNeedsItem;
  selectedChoice: number;
  focusMode: boolean;
  onConfirm: (choice: string) => void;
  onLater?: () => void;
  onMore: () => void;
  onOpen: () => void;
  onSkip?: () => void;
}) {
  const { spacing } = useTheme();
  const isTier3 = item.tier === 3;
  const canChooseInline = item.gate === "choose" && item.choiceDecision != null && !item.stale && item.row.reply?.x == null;

  let primaryLabel: string | null = null;
  let primaryChoice: string | null = null;
  if (canChooseInline && item.choiceDecision) {
    const rich = item.choiceDecision.choices ?? [];
    const choiceObj = rich[selectedChoice];
    const opt = choiceObj?.label ?? item.choiceDecision.options[selectedChoice] ?? item.choiceDecision.options[0];
    if (opt !== undefined) {
      primaryChoice = opt;
      primaryLabel = `Confirm · ${choiceObj?.title ?? answerLabel(opt)}`;
    }
  } else if (item.answers) {
    const first = item.answers.options[0];
    primaryChoice = first ?? "Done";
    primaryLabel = first !== undefined ? answerLabel(first) : "I did it";
  }

  const others = item.answers?.options.slice(1) ?? [];

  return (
    <View style={{ gap: spacing.xs }}>
      {primaryLabel && primaryChoice ? (
        isTier3 ? (
          <HoldToConfirmButton
            testID="tier3-hold-btn"
            label={`Hold to ${primaryLabel.toLowerCase()}`}
            onConfirm={() => onConfirm(primaryChoice)}
          />
        ) : (
          <Button label={primaryLabel} onPress={() => onConfirm(primaryChoice)} block />
        )
      ) : (
        <Button
          label={item.row.reply?.x != null ? "Open to reply" : "Open to review"}
          variant={isTier3 ? "destructive" : "secondary"}
          onPress={onOpen}
          block
        />
      )}

      <View style={[styles.secRow, { gap: spacing.xs }]}>
        {!canChooseInline && others.length === 1 ? (
          <Grow>
            <Button label={answerLabel(others[0]!)} variant="secondary" onPress={() => onConfirm(others[0]!)} block />
          </Grow>
        ) : !canChooseInline && others.length > 1 ? (
          <Grow>
            <Button label="More" variant="secondary" onPress={onMore} accessibilityLabel="Other answers" block />
          </Grow>
        ) : null}
        {onLater ? (
          <Grow>
            <Button label="Later" variant="secondary" onPress={onLater} accessibilityLabel="Not now, next week" block />
          </Grow>
        ) : null}
        {focusMode && onSkip ? (
          <Grow>
            <Button label="Skip" variant="secondary" onPress={onSkip} block />
          </Grow>
        ) : null}
        <Grow>
          <Button label="Open" variant="secondary" onPress={onOpen} block />
        </Grow>
      </View>
    </View>
  );
}

function ApprovalActionDock({
  item,
  busy,
  focusMode,
  onApprove,
  onReject,
  onOpen,
  onSkip,
}: {
  item: ApprovalNeedsItem;
  busy: boolean;
  focusMode: boolean;
  onApprove: () => void;
  onReject: () => void;
  onOpen: () => void;
  onSkip?: () => void;
}) {
  const { spacing } = useTheme();
  return (
    <View style={{ gap: spacing.xs }}>
      {item.tier === 3 ? (
        <HoldToConfirmButton testID="tier3-hold-btn" label="Hold to approve" loading={busy} onConfirm={onApprove} />
      ) : (
        <Button label="Approve" onPress={onApprove} loading={busy} block />
      )}
      <View style={[styles.secRow, { gap: spacing.xs }]}>
        <Grow>
          <Button label="Reject" variant="secondary" disabled={busy} onPress={onReject} block />
        </Grow>
        {focusMode && onSkip ? (
          <Grow>
            <Button label="Skip" variant="secondary" disabled={busy} onPress={onSkip} block />
          </Grow>
        ) : null}
        <Grow>
          <Button label="Open" variant="secondary" onPress={onOpen} block />
        </Grow>
      </View>
    </View>
  );
}

function Grow({ children }: { children: ReactNode }) {
  return <View style={styles.flex}>{children}</View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, overflow: "hidden" },
  tier3Banner: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  metaChips: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", flex: 1 },
  flex: { flex: 1 },
  tnums: { fontVariant: ["tabular-nums"] },
  consequence: { flexDirection: "row", alignItems: "center", borderWidth: StyleSheet.hairlineWidth },
  choiceCard: { borderWidth: 1 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLeft: { flexDirection: "row", alignItems: "center", flex: 1 },
  impactTable: { borderWidth: 1, overflow: "hidden" },
  impactRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  impactKey: { width: 82 },
  box: { borderWidth: 1 },
  mono: { fontFamily: monoFont },
  upper: { textTransform: "uppercase" },
  secRow: { flexDirection: "row", alignItems: "center" },
  evidenceToggle: {
    minHeight: minTap - 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: StyleSheet.hairlineWidth,
  },
  evidenceDrawer: { borderWidth: StyleSheet.hairlineWidth },
});

import * as Clipboard from "expo-clipboard";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { TaskArtifact } from "@/api";
import { useTheme } from "@/theme";
import { Chip, Icon, Markdown, Text, type ChipTone } from "@/ui";
import { CircularProgressRing } from "./CircularProgressRing";
import { ringState, type ThreadState } from "./threadState";

const badgeTone: Record<ThreadState, ChipTone> = {
  running: "running",
  waiting: "needsYou",
  ready: "muted",
  done: "done",
  failed: "danger",
};

/** The page's one status badge. */
export function ThreadBadge({ state, label }: { state: ThreadState; label: string }) {
  return (
    <View testID="thread-badge" accessibilityLabel={`State: ${label}`}>
      <Chip label={label} tone={badgeTone[state]} strong={state === "waiting"} />
    </View>
  );
}

export interface LiveActivityCardProps {
  state: ThreadState;
  done: number;
  total: number;
  /** The step it's on (or blocked at). */
  headline: string;
  meta: string;
  /** The full checklist, shown on demand. */
  steps?: ReactNode;
  /** The decision card, in the hero while it waits on you. */
  children?: ReactNode;
}

/** The running (or waiting) hero: the ring, the step it's on, and every step on demand. */
export function LiveActivityCard({ state, done, total, headline, meta, steps, children }: LiveActivityCardProps) {
  const { colors, radius, spacing } = useTheme();
  const [open, setOpen] = useState(false);
  const waiting = state === "waiting";
  return (
    <View
      testID={waiting ? "thread-hero-waiting" : "thread-hero-running"}
      style={[
        styles.card,
        {
          gap: spacing.md,
          padding: spacing.lg,
          borderRadius: radius.lg,
          backgroundColor: colors.surfaceL1,
          borderColor: waiting ? colors.statusWarning : colors.borderDefault,
        },
      ]}
    >
      <View style={[styles.row, { gap: spacing.md }]}>
        <CircularProgressRing done={done} total={total} state={ringState(state)} size={40} />
        <View style={styles.flex}>
          <Text variant="caption" tone={waiting ? "needsYou" : "secondary"} weight="600">
            {waiting ? "Waiting on you" : "Working now"}
          </Text>
          <Text variant="headline" numberOfLines={2}>
            {headline}
          </Text>
          {meta ? (
            <Text variant="footnote" tone="tertiary">
              {meta}
            </Text>
          ) : null}
        </View>
      </View>
      {children}
      {steps && total > 0 ? (
        <>
          <Pressable
            testID="thread-show-steps"
            onPress={() => setOpen(!open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            style={[styles.row, { gap: spacing.xs }]}
          >
            <Text variant="footnote" tone="secondary" weight="600">
              {open ? "Hide steps" : `Show all ${total} steps`}
            </Text>
            <Icon name={open ? "chevron-up" : "chevron-down"} size={14} color={colors.textSecondary} />
          </Pressable>
          {open ? steps : null}
        </>
      ) : null}
    </View>
  );
}

/** A finished journey in one line: "✓ 5/5 steps completed · Show steps & trace", opening the steps and the trace. */
export function CompletedJourneyPill({
  done,
  total,
  state,
  children,
}: {
  done: number;
  total: number;
  state: ThreadState;
  children?: ReactNode;
}) {
  const { colors, radius, spacing } = useTheme();
  const [open, setOpen] = useState(false);
  const complete = total > 0 && done >= total;
  return (
    <View style={{ gap: spacing.sm }}>
      <Pressable
        testID="thread-journey-pill"
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={[
          styles.row,
          styles.pill,
          { gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.controlFill },
        ]}
      >
        <CircularProgressRing done={done} total={total} state={complete || state === "done" ? "done" : "idle"} size={16} />
        <Text variant="footnote" weight="600" numberOfLines={1} style={styles.shrink}>
          {total > 0 ? `${done}/${total} steps completed` : state === "done" ? "Completed" : "No steps"}
        </Text>
        <Text variant="footnote" tone="secondary" numberOfLines={1}>
          · {open ? "Hide steps & trace" : "Show steps & trace"}
        </Text>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={14} color={colors.textSecondary} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/** What the task came to, first: its result in words, what to confirm, and its files with Open and Copy. */
export function ResultCard({
  text,
  callouts,
  files,
  onOpenFile,
}: {
  text: string | null;
  callouts: readonly string[];
  files: readonly TaskArtifact[];
  onOpenFile: (file: TaskArtifact) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [copied, setCopied] = useState<number | null>(null);
  if (!text && files.length === 0) return null;
  return (
    <View
      testID="thread-result"
      style={[
        styles.card,
        {
          gap: spacing.md,
          padding: spacing.lg,
          borderRadius: radius.lg,
          backgroundColor: colors.surfaceL1,
          borderColor: colors.borderDefault,
        },
      ]}
    >
      <View style={[styles.row, { gap: spacing.sm }]}>
        <Icon name="sparkles-outline" size={16} color={colors.focal} />
        <Text variant="footnote" weight="600" tone="secondary">
          Result
        </Text>
      </View>
      {text ? <Markdown text={text} /> : null}
      {callouts.map((line, i) => (
        <View
          key={`c-${i}`}
          testID="thread-callout"
          style={[styles.row, { gap: spacing.sm, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.statusWarningBg }]}
        >
          <Icon name="alert-circle-outline" size={16} color={colors.statusWarningText} />
          <Text variant="callout" style={[styles.flex, { color: colors.statusWarningText }]}>
            {line}
          </Text>
        </View>
      ))}
      {files.map((file) => (
        <View key={file.id} testID="thread-result-file" style={[styles.row, { gap: spacing.sm }]}>
          <Icon name={file.kind === "link" ? "link-outline" : "document-text-outline"} size={16} color={colors.textSecondary} />
          <Text variant="callout" numberOfLines={1} style={styles.flex}>
            {file.caption ?? file.name}
          </Text>
          <Pressable onPress={() => onOpenFile(file)} accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} hitSlop={6}>
            <Text variant="footnote" tone="accent" weight="600">
              Open
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              Clipboard.setStringAsync(file.url)
                .then(() => setCopied(file.id))
                .catch(() => undefined);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Copy the link to ${file.name}`}
            hitSlop={6}
          >
            <Text variant="footnote" tone="secondary" weight="600">
              {copied === file.id ? "Copied" : "Copy"}
            </Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1 },
  row: { flexDirection: "row", alignItems: "center" },
  flex: { flex: 1, gap: 2 },
  shrink: { flexShrink: 1 },
  pill: { minHeight: 34, alignSelf: "flex-start" },
});

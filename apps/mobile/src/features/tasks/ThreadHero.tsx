import * as Clipboard from "expo-clipboard";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { TaskArtifact } from "@/api";
import { MediaGallery } from "./MediaGallery";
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
}

/** The running hero: the ring, the step it's on, and every step on demand. */
export function LiveActivityCard({ state, done, total, headline, meta, steps }: LiveActivityCardProps) {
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

const resultWords: Record<ThreadState, string> = {
  waiting: "Recommendation",
  running: "So far",
  ready: "Ready for review",
  done: "Result",
  failed: "Where it stopped",
};

/**
 * What the task came to, first and in every state: its result in words, what to confirm, then its outputs: an HTML
 * deliverable with Open, its pictures and videos as a gallery, the other files with Open and Copy. Run logs are not outputs; they live in
 * Activity & logs.
 */
export function ResultCard({
  state = "done",
  text,
  callouts,
  files,
  media = [],
  onOpenFile,
}: {
  state?: ThreadState;
  text: string | null;
  callouts: readonly string[];
  files: readonly TaskArtifact[];
  /** Its pictures and videos, shown as a gallery. */
  media?: readonly TaskArtifact[];
  onOpenFile: (file: TaskArtifact) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [copied, setCopied] = useState<number | null>(null);
  if (!text && files.length === 0 && media.length === 0) return null;
  const isHtml = (f: TaskArtifact) => f.kind === "html" || /\.html?$/i.test(f.name);
  const reports = files.filter(isHtml);
  const rest = files.filter((f) => !isHtml(f));
  return (
    <View testID="thread-result" style={{ gap: spacing.md }}>
      {text ? (
        <View style={{ gap: spacing.xs }}>
          <View style={[styles.row, { gap: spacing.sm }]}>
            <Icon name="sparkles-outline" size={16} color={colors.focal} />
            <Text variant="footnote" weight="600" tone="secondary">
              {resultWords[state]}
            </Text>
          </View>
          <Markdown text={text} />
        </View>
      ) : null}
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
      {reports.map((file) => (
        <Pressable
          key={file.id}
          testID="thread-result-report"
          onPress={() => onOpenFile(file)}
          accessibilityRole="button"
          accessibilityLabel={`Open ${file.name}`}
          style={[
            styles.row,
            styles.card,
            {
              gap: spacing.md,
              padding: spacing.md,
              borderRadius: radius.lg,
              backgroundColor: colors.surfaceL1,
              borderColor: colors.borderDefault,
            },
          ]}
        >
          <Icon name="globe-outline" size={20} color={colors.textSecondary} />
          <View style={styles.flex}>
            <Text variant="callout" weight="600" numberOfLines={1}>
              {file.name}
            </Text>
            <Text variant="footnote" tone="secondary" numberOfLines={2}>
              {file.caption ? `HTML report · ${file.caption}` : "HTML report"}
            </Text>
          </View>
          <Text variant="footnote" tone="accent" weight="600">
            Open
          </Text>
        </Pressable>
      ))}
      <MediaGallery items={media} />
      {rest.map((file) => (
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
});

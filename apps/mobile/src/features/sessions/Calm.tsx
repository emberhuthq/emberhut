import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { ASSISTANT, OWNER, type SessionStep } from "@/api";
import { Attachments } from "@/features/chat/Attachments";
import { inBackground } from "@/log";
import { monoFont, useTheme } from "@/theme";
import { Collapsible, Icon, Text } from "@/ui";
import { CodeBlock, DiffBlock } from "./Blocks";
import { Elapsed } from "./Elapsed";
import { callFailed, callLine, checklistNow, type Checklist, type EditCard, type Group } from "./fold";
import { brief, tokenCount, whoSaid, type ToolCall } from "./transcript";

// The calm session view's parts: a message to the session, a folded group of tool work with its edits, the one live
// line at the end, and the checklist pinned at the top. The agent's own words are LongText (Blocks.tsx).

/**
 * A message to the session. Yours on the right in your bubble; Emberhut's (or another session's) on the left under who
 * sent it; a queued one dashed, with what happens to it and a way to send it now.
 */
export function Said({ step, queued, onSendNow }: { step: SessionStep; queued: boolean; onSendNow?: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const words = brief(step.text ?? "");
  const files = step.files ?? [];
  const showWords = words.trim() !== "" && !(files.length > 0 && words === "(see the files)");
  if (step.by === OWNER) {
    return (
      <View
        style={[
          styles.mine,
          {
            gap: spacing.xs,
            padding: spacing.sm + 2,
            paddingHorizontal: spacing.md,
            borderRadius: radius.lg,
            borderBottomRightRadius: radius.sm,
            backgroundColor: queued ? colors.background : colors.bubbleMine,
            borderWidth: queued ? 1 : 0,
            borderStyle: "dashed",
            borderColor: colors.accent,
          },
        ]}
        accessibilityLabel={`You${queued ? ", queued" : ""}: ${words}`}
      >
        {showWords && (
          <Text variant="callout" selectable style={{ color: queued ? colors.text : colors.onBubbleMine }}>
            {words}
          </Text>
        )}
        {files.length > 0 && <Attachments files={files} />}
        {queued && (
          <View style={[styles.row, { gap: spacing.sm }]}>
            <Icon name="time-outline" size={12} color={colors.textSecondary} />
            <Text variant="caption" tone="secondary">
              Queued · runs after this turn
            </Text>
            {onSendNow && (
              <Pressable onPress={onSendNow} accessibilityRole="button" accessibilityLabel="Send it now: stops this turn" hitSlop={10}>
                <Text variant="caption" tone="accent" weight="600">
                  Send now
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }
  const ember = step.by === ASSISTANT;
  return (
    <View style={{ gap: 3, paddingLeft: spacing.sm + 2, borderLeftWidth: 3, borderLeftColor: ember ? colors.accent : colors.border }}>
      <View style={[styles.row, { gap: spacing.xs }]}>
        {ember && <View style={[styles.emberDot, { backgroundColor: colors.accent }]} />}
        <Text variant="caption" weight="600">
          {whoSaid(step.by)}
        </Text>
      </View>
      {showWords && <Collapsible text={words} variant="footnote" />}
      {files.length > 0 && <Attachments files={files} />}
    </View>
  );
}

/** A finished thought, inside an opened group when thinking shows: "Thought for 2s" and what it thought. */
function Thought({ step }: { step: SessionStep }) {
  const { spacing } = useTheme();
  const secs = step.ms === undefined ? null : Math.max(1, Math.round(step.ms / 1000));
  return (
    <View style={{ gap: 2 }}>
      <Text variant="caption" tone="secondary" weight="600">
        {secs === null ? "Thought" : `Thought for ${secs}s`}
      </Text>
      {(step.text ?? "").trim() !== "" && (
        <Text variant="caption" tone="secondary" selectable style={[styles.italic, { paddingLeft: spacing.sm }]}>
          {step.text}
        </Text>
      )}
    </View>
  );
}

/** One call in an opened group, in plain words; open, what it returned (an edit, its diff). */
function CallRow({ tool, onAgent }: { tool: ToolCall; onAgent?: (call: ToolCall) => void }) {
  const { colors, spacing } = useTheme();
  const [open, setOpen] = useState(false);
  const failed = callFailed(tool);
  const line = callLine(tool);
  const agent = tool.call.name === "Agent" || tool.call.name === "Task";
  const press = agent && onAgent && tool.call.id ? () => onAgent(tool) : () => setOpen((o) => !o);
  return (
    <View style={{ gap: spacing.xs }}>
      <Pressable
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={`${line}${failed ? ", failed" : ""}`}
        accessibilityState={{ expanded: open }}
        style={[styles.row, { gap: spacing.sm, minHeight: 26 }]}
      >
        <Text
          variant="caption"
          numberOfLines={open ? 6 : 1}
          style={[styles.fill, line.startsWith("$ ") && styles.mono, { color: failed ? colors.danger : colors.textSecondary }]}
        >
          {line}
        </Text>
        {tool.result === null ? null : (
          <Icon name={agent ? "chevron-forward" : open ? "chevron-up" : "chevron-down"} size={11} color={colors.textTertiary} />
        )}
      </Pressable>
      {open && (
        <View style={{ gap: spacing.xs }}>
          {tool.call.diff ? <DiffBlock text={tool.call.diff} /> : null}
          {tool.result?.text ? <CodeBlock title={failed ? "Error" : "Output"} text={tool.result.text} error={failed} /> : null}
          {!tool.call.diff && !tool.result?.text && tool.call.input ? <CodeBlock title="Input" text={tool.call.input} /> : null}
        </View>
      )}
    </View>
  );
}

/**
 * A group of tool work as one calm line ("Edited view.ts +3 −1, ran the tests · 1 failed"); open, each call on its own
 * line. Its edits sit under it as one compact card, open or not. A running group shows only what it finished: what it's
 * on now is the live line's.
 */
export function GroupView({
  group,
  thinking,
  onToggle,
  onAgent,
}: {
  group: Group;
  /** Show its thinking when opened. */
  thinking: boolean;
  /** It opened or closed: the screen keeps what's read in place. */
  onToggle?: () => void;
  onAgent?: (call: ToolCall) => void;
}) {
  const { colors, spacing } = useTheme();
  const [open, setOpen] = useState(false);
  const finished = group.running ? group.calls.filter((c) => c.result !== null) : group.calls;
  const words = group.label === "" ? null : group.label;
  const toggle = () => {
    onToggle?.();
    setOpen((o) => !o);
  };
  if (words === null && group.edits.length === 0) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      {words !== null && (
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={`${words}${group.failed > 0 ? `, ${group.failed} failed` : ""}`}
          accessibilityHint={open ? "Hides the steps" : "Shows each step"}
          accessibilityState={{ expanded: open }}
          style={[styles.row, { gap: spacing.sm + 2, minHeight: 28 }]}
        >
          <View style={[styles.bullet, { backgroundColor: colors.textTertiary }]} />
          <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.shrink}>
            {words}
          </Text>
          {group.failed > 0 && (
            <Text variant="footnote" tone="danger">
              · {group.failed} failed
            </Text>
          )}
          <View style={styles.fill} />
          <Icon name={open ? "chevron-down" : "chevron-forward"} size={12} color={colors.textTertiary} />
        </Pressable>
      )}
      {open && (
        <View
          style={{
            gap: 2,
            marginLeft: 3,
            paddingLeft: spacing.md,
            borderLeftWidth: StyleSheet.hairlineWidth,
            borderLeftColor: colors.border,
          }}
        >
          {thinking && group.thoughts.map((t) => <Thought key={t.seq} step={t} />)}
          {(group.running ? finished : group.calls).map((c) => (
            <CallRow key={c.call.seq} tool={c} onAgent={onAgent} />
          ))}
        </View>
      )}
      {group.edits.length > 0 && <EditsCard edits={group.edits} onToggle={onToggle} />}
    </View>
  );
}

const shownFiles = 3;

/**
 * A group's edits as one compact card. One file: its name, +/− and its first changed lines. Several: "3 files · +17 −6",
 * a row each (three, then "+N more"), a row opening that file's diff under its name.
 */
function EditsCard({ edits, onToggle }: { edits: EditCard[]; onToggle?: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const [all, setAll] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const card = {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginLeft: spacing.md + 3,
    overflow: "hidden" as const,
  };
  if (edits.length === 1) {
    const e = edits[0]!;
    return (
      <View style={card}>
        <FileHead edit={e} />
        <DiffBlock text={e.diff} limit={3} bare />
      </View>
    );
  }
  const add = edits.reduce((n, e) => n + e.add, 0);
  const del = edits.reduce((n, e) => n + e.del, 0);
  const shown = all ? edits : edits.slice(0, shownFiles);
  return (
    <View style={card}>
      <View style={[styles.row, { paddingHorizontal: spacing.sm + 2, paddingTop: spacing.sm, paddingBottom: spacing.xs }]}>
        <Text variant="footnote" weight="600" style={styles.fill}>
          {edits.length} files changed
        </Text>
        <Counts add={add} del={del} />
      </View>
      {shown.map((e) => (
        <View key={e.path}>
          <Pressable
            onPress={() => {
              onToggle?.();
              setFile((f) => (f === e.path ? null : e.path));
            }}
            accessibilityRole="button"
            accessibilityLabel={`${e.file}, ${e.add} added, ${e.del} removed`}
            accessibilityState={{ expanded: file === e.path }}
            style={[styles.row, { gap: spacing.sm, paddingHorizontal: spacing.sm + 2, minHeight: 30 }]}
          >
            <Icon name={e.created ? "add" : "pencil"} size={11} color={colors.textTertiary} />
            <Text variant="caption" numberOfLines={1} ellipsizeMode="middle" style={[styles.fill, styles.mono]}>
              {e.file}
            </Text>
            <Counts add={e.add} del={e.del} />
            <Icon name={file === e.path ? "chevron-up" : "chevron-down"} size={11} color={colors.textTertiary} />
          </Pressable>
          {file === e.path && <DiffBlock text={e.diff} bare />}
        </View>
      ))}
      {edits.length > shownFiles && (
        <Pressable
          onPress={() => {
            onToggle?.();
            setAll((a) => !a);
          }}
          accessibilityRole="button"
          style={{ paddingHorizontal: spacing.sm + 2, paddingVertical: spacing.xs + 2 }}
        >
          <Text variant="caption" tone="accent" weight="600">
            {all ? "Fewer" : `+${edits.length - shownFiles} more`}
          </Text>
        </Pressable>
      )}
      <View style={{ height: spacing.xs }} />
    </View>
  );
}

function FileHead({ edit }: { edit: EditCard }) {
  const { spacing } = useTheme();
  return (
    <View style={[styles.row, { gap: spacing.sm, paddingHorizontal: spacing.sm + 2, paddingVertical: spacing.sm - 2 }]}>
      <Text variant="caption" tone="tertiary" style={styles.mono}>
        {edit.created ? "new" : "edit"}
      </Text>
      <Text variant="footnote" weight="600" numberOfLines={1} ellipsizeMode="middle" style={styles.fill}>
        {edit.file}
      </Text>
      <Counts add={edit.add} del={edit.del} />
    </View>
  );
}

function Counts({ add, del }: { add: number; del: number }) {
  return (
    <Text variant="caption" style={{ fontVariant: ["tabular-nums"] }}>
      <Text variant="caption" tone="done">
        +{add}
      </Text>{" "}
      <Text variant="caption" tone="danger">
        −{del}
      </Text>
    </Text>
  );
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    inBackground(AccessibilityInfo.isReduceMotionEnabled().then(setReduced), "Calm: reduce motion");
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => listener.remove();
  }, []);
  return reduced;
}

/**
 * The one live line at the end of a running turn: an ember glowing and what it's doing in plain words. How long and
 * how many tokens show only on a long press.
 */
export function LiveLine({ word, since, tokens }: { word: string; since: string | null; tokens: number | null }) {
  const { colors, spacing } = useTheme();
  const reduced = useReducedMotion();
  const [glow] = useState(() => new Animated.Value(1));
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, glow]);
  return (
    <Pressable
      onLongPress={() => setMore((m) => !m)}
      accessibilityRole="text"
      accessibilityLabel={`${word}. Long press for how long and how many tokens.`}
      style={[styles.row, { gap: spacing.sm + 2, minHeight: 28 }]}
    >
      <View style={[styles.halo, { backgroundColor: colors.accentSoft }]}>
        <Animated.View style={[styles.emberDot, styles.liveDot, { backgroundColor: colors.accent, opacity: glow }]} />
      </View>
      <Text variant="footnote" weight="500" numberOfLines={1} style={styles.shrink}>
        {word}
      </Text>
      {more && (
        <View style={[styles.row, { gap: spacing.sm }]}>
          <Elapsed since={since} tone="tertiary" />
          {tokens !== null && tokens > 0 && (
            <Text variant="caption" tone="tertiary">
              ↓ {tokenCount(tokens)} tokens
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
}

/** Progress as a ring: how much of the checklist is done. */
function Ring({ done, total, size = 18 }: { done: number; total: number; size?: number }) {
  const { colors } = useTheme();
  const r = size / 2 - 2;
  const c = 2 * Math.PI * r;
  return (
    <Svg width={size} height={size} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.surfaceRaised} strokeWidth={3} fill="none" />
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={done === total ? colors.done : colors.accent}
        strokeWidth={3}
        fill="none"
        strokeDasharray={`${(c * done) / Math.max(1, total)} ${c}`}
        strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </Svg>
  );
}

/** The session's checklist pinned under the header: a ring and the step it's on; open, every step ticked or not. */
export function PinnedChecklist({ list, running = true, onToggle }: { list: Checklist; running?: boolean; onToggle?: () => void }) {
  const { colors, spacing } = useTheme();
  const [open, setOpen] = useState(false);
  const { done, total, now } = checklistNow(list, running);
  const name = list.source === "plan" ? "Plan" : "To-do";
  return (
    <View
      style={{
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        backgroundColor: colors.surface,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
        gap: spacing.xs + 2,
      }}
    >
      <Pressable
        onPress={() => {
          onToggle?.();
          setOpen((o) => !o);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${done} of ${total} done${now ? `, now: ${now}` : ""}`}
        accessibilityState={{ expanded: open }}
        style={[styles.row, { gap: spacing.sm, minHeight: 26 }]}
      >
        <Ring done={done} total={total} />
        <Text variant="footnote" weight="600">
          {done} of {total}
        </Text>
        {now && (
          <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.shrink}>
            · {now}
          </Text>
        )}
        <View style={styles.fill} />
        <Icon name={open ? "chevron-up" : "chevron-down"} size={12} color={colors.textTertiary} />
      </Pressable>
      {open &&
        list.items
          .filter((i) => i.state !== "skipped")
          .map((i) => (
            <View key={i.id} style={[styles.row, { gap: spacing.sm, paddingLeft: 2 }]}>
              <Icon
                name={
                  i.state === "done"
                    ? "checkmark-circle"
                    : i.state === "doing"
                      ? running
                        ? "radio-button-on"
                        : "pause-circle-outline"
                      : i.state === "blocked"
                        ? "alert-circle-outline"
                        : "ellipse-outline"
                }
                size={15}
                color={
                  i.state === "done"
                    ? colors.done
                    : i.state === "doing"
                      ? running
                        ? colors.accent
                        : colors.textSecondary
                      : i.state === "blocked"
                        ? colors.warning
                        : colors.textTertiary
                }
              />
              <Text
                variant="footnote"
                tone={i.state === "done" ? "secondary" : "primary"}
                weight={i.state === "doing" && running ? "600" : "400"}
                numberOfLines={2}
                style={[styles.fill, i.state === "done" && styles.struck]}
              >
                {i.title}
              </Text>
            </View>
          ))}
    </View>
  );
}

/** A turn that didn't finish: stopped, or failed. */
export function EndNote({ step }: { step: SessionStep }) {
  const { colors, spacing } = useTheme();
  const stopped = step.outcome === "interrupted" || step.outcome === "stopped";
  return (
    <View style={[styles.row, { gap: spacing.xs }]}>
      <Icon
        name={stopped ? "stop-circle-outline" : "alert-circle-outline"}
        size={14}
        color={stopped ? colors.textSecondary : colors.danger}
      />
      <Text variant="footnote" tone={stopped ? "secondary" : "danger"}>
        {stopped ? "Stopped" : step.kind === "end" ? `Ended: ${step.outcome ?? ""}` : (step.text ?? "")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  mono: { fontFamily: monoFont },
  italic: { fontStyle: "italic" },
  struck: { textDecorationLine: "line-through" },
  mine: { alignSelf: "flex-end", maxWidth: "86%" },
  emberDot: { width: 8, height: 8, borderRadius: 4 },
  liveDot: { width: 9, height: 9, borderRadius: 4.5 },
  halo: { width: 17, height: 17, borderRadius: 8.5, alignItems: "center", justifyContent: "center" },
  bullet: { width: 7, height: 7, borderRadius: 3.5, marginLeft: 1, opacity: 0.7 },
});

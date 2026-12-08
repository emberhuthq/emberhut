import { useNavigation } from "@react-navigation/native";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { type Issue, type TaskArtifact, type TaskLink } from "@/api";
import { ServerImage } from "@/features/files/ServerImage";
import { parseInstant, weekdayClock } from "@/format/time";
import { useTheme, type Palette } from "@/theme";
import { Icon, ListRow, Section, Text, type ChipTone, type IconName } from "@/ui";
import { statusName } from "./model";
import type { RunStatusKind } from "./taskPage";
import { TaskStateMark } from "./StateMark";

/** A run's STATUS as a chip and a mark: done, working, blocked, needs you. */
export const runTones: Record<RunStatusKind, ChipTone & keyof Palette> = {
  done: "done",
  working: "working",
  blocked: "danger",
  needs: "needsYou",
};

/** What it produced: pictures and videos as tiles, then documents and links; each opens full screen or in its app. */
export function Results({ items, title = "Results" }: { items: TaskArtifact[]; title?: string }) {
  const { radius, spacing } = useTheme();
  const navigation = useNavigation();
  const media = items.filter((a) => a.thumb);
  const rest = items.filter((a) => !a.thumb && !a.x);
  const open = (a: TaskArtifact) => {
    if (a.kind === "link" || /^https?:\/\//.test(a.url)) void Linking.openURL(a.url).catch(() => undefined);
    else navigation.navigate("File", { path: a.url, name: a.name, kind: a.kind === "video" ? "video" : a.thumb ? "image" : "file" });
  };
  if (media.length === 0 && rest.length === 0) return null;
  return (
    <Section title={title} count={media.length + rest.length}>
      {media.length > 0 ? (
        <ScrollView
          key="media"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.sm, padding: spacing.md }}
        >
          {media.map((a) => (
            <Pressable
              key={a.id}
              onPress={() => open(a)}
              accessibilityRole="button"
              accessibilityLabel={`${a.kind === "video" ? "Play" : "Open"} ${a.caption ?? a.name}`}
            >
              <ServerImage path={a.thumb!} style={{ width: 200, height: 124, borderRadius: radius.md }} />
              {a.kind === "video" ? (
                <View style={[StyleSheet.absoluteFill, styles.center]}>
                  <Icon name="play-circle" size={40} color="#FFFFFF" />
                </View>
              ) : null}
              <Text variant="caption" tone="secondary" numberOfLines={1} style={{ width: 200, marginTop: spacing.xs }}>
                {a.caption ?? a.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {rest.map((a) => (
        <ListRow
          key={a.id}
          icon={artifactIcon(a)}
          title={a.caption ?? a.name}
          subtitle={a.caption ? a.name : undefined}
          onPress={() => open(a)}
          opens={a.kind !== "link"}
        />
      ))}
    </Section>
  );
}

function artifactIcon(a: TaskArtifact): IconName {
  if (a.kind === "link") return a.url.includes("/pull/") ? "git-pull-request-outline" : "link-outline";
  if (a.kind === "pdf") return "document-attach-outline";
  if (a.name.endsWith(".html")) return "newspaper-outline";
  return "document-text-outline";
}

const linkIcons: Record<string, IconName> = { thread: "chatbox-ellipses-outline", ticket: "ticket-outline", chat: "chatbubble-outline" };

/** A thread, ticket or chat that moves the task, with where it stands and its latest word. */
export function LinkRow({ link }: { link: TaskLink }) {
  const at = parseInstant(link.at);
  const status = link.status && link.status !== "unknown" ? (link.status === "completed" ? "finished" : link.status.toLowerCase()) : null;
  const sub = [
    status,
    link.kind === "thread" ? link.machine : link.kind === "ticket" && link.title !== link.ref ? link.ref : null,
    at ? weekdayClock(at) : null,
    link.line,
  ]
    .filter(Boolean)
    .join(" · ");
  return <ListRow icon={linkIcons[link.kind] ?? "link-outline"} title={link.title ?? link.ref} subtitle={sub || undefined} />;
}

/** A subtask or a finding in the page: its mark and title, opening its own page. */
export function TaskLinkRow({ task, onPress }: { task: Issue; onPress: () => void }) {
  const { colors, spacing } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${task.key} ${task.title}, ${statusName(task)}`}
      style={({ pressed }) => [
        styles.line,
        {
          gap: spacing.md,
          padding: spacing.md,
          paddingHorizontal: spacing.lg,
          backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
        },
      ]}
    >
      <TaskStateMark task={task} />
      <Text style={{ flex: 1 }} numberOfLines={2}>
        {task.title}
      </Text>
      <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center" },
  label: { width: 72 },
  center: { alignItems: "center", justifyContent: "center" },
});

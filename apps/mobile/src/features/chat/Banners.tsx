import { Pressable, StyleSheet, View } from "react-native";
import type { TargetBadge } from "@/api";
import { isTargetOffline } from "@/features/ember/target";
import { hostOf } from "@/features/settings/servers";
import { inBackground } from "@/log";
import { fallbackStore } from "@/services";
import { useFallback, useSession } from "@/state/hooks";
import { useTheme } from "@/theme";
import { Button, Icon, Text, type IconName } from "@/ui";

function Banner({
  icon,
  color,
  title,
  detail,
  action,
}: {
  icon: IconName;
  color: string;
  title: string;
  detail?: string;
  action?: React.ReactNode;
}) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View
      style={[
        styles.row,
        { gap: spacing.md, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Icon name={icon} color={color} weight="duotone" />
      <View style={styles.fill}>
        <Text variant="callout" weight="600">
          {title}
        </Text>
        {detail ? (
          <Text variant="footnote" tone="secondary">
            {detail}
          </Text>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/** Paused: said where you type, with the one button that undoes it. */
export function PausedBanner({ onResume, resuming }: { onResume: () => void; resuming: boolean }) {
  const { colors } = useTheme();
  return (
    <Banner
      icon="pause-circle"
      color={colors.textSecondary}
      title="Emberhut is paused"
      detail="It wakes for nothing until you resume it. It still answers you here."
      action={<Button label="Resume" onPress={onResume} loading={resuming} />}
    />
  );
}

export function OfflineBanner({ reason }: { reason: string }) {
  const { colors } = useTheme();
  return (
    <Banner
      icon="cloud-offline-outline"
      color={colors.warning}
      title={reason}
      detail="Showing what Emberhut said last. It tries again every second."
    />
  );
}

/** Pinned hut is offline: offer answering on the server once or changing target. */
export function HutOfflineBanner({
  target,
  busy,
  onServerOnce,
  onChangeTarget,
}: {
  target: TargetBadge | null | undefined;
  busy: boolean;
  onServerOnce: () => void;
  onChangeTarget: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  if (!isTargetOffline(target) || !target) return null;
  const waiting = target.waiting === true;
  return (
    <View
      style={[
        styles.columnBanner,
        { gap: spacing.sm, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={[styles.rowHeader, { gap: spacing.md }]}>
        <Icon name="hardware-chip-outline" color={colors.warning} weight="duotone" />
        <View style={styles.fill}>
          <Text variant="callout" weight="600">
            {waiting ? `Waiting for ${target.label} to come back online` : `${target.label} is offline`}
          </Text>
          <Text variant="footnote" tone="secondary">
            Turns hold until the hut reconnects instead of falling back quietly.
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
        <Button label="Answer from the server this time" onPress={onServerOnce} loading={busy} />
        <Button label="Change target" variant="secondary" onPress={onChangeTarget} />
      </View>
    </View>
  );
}

/**
 * On the fallback server: the server stopped answering, so requests go to the fallback server until Try again finds the
 * server answering (the app never goes back by itself).
 */
export function FallbackBanner() {
  const { colors } = useTheme();
  const server = useSession((s) => s.serverUrl);
  const fallback = useSession((s) => s.fallback?.url);
  const checking = useFallback((s) => s.checking);
  const stillDown = useFallback((s) => s.stillDown);
  const tryAgain = () => inBackground(fallbackStore.getState().tryAgain(), "FallbackBanner: tryAgain");
  return (
    <Banner
      icon="swap-horizontal"
      color={colors.warning}
      title={`${server ? hostOf(server) : "Your server"} isn't answering`}
      detail={`You're on the fallback server${fallback ? `, ${hostOf(fallback)}` : ""}.${stillDown ? " Still no answer: try again later." : ""}`}
      action={<Button label="Try again" onPress={tryAgain} loading={checking} />}
    />
  );
}

/** Emberhut handed you the browser: one tap opens it, where you do the step and hands it back. */
export function HandoffBanner({ line, onOpen }: { line: string; onOpen: () => void }) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${line}. Opens the browser`}
      style={({ pressed }) => [
        styles.row,
        {
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: radius.lg,
          backgroundColor: colors.surface,
          borderColor: colors.needsYou,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <Icon name="hand-left" color={colors.needsYou} weight="duotone" />
      <Text variant="callout" weight="600" numberOfLines={2} style={styles.fill}>
        {line}
      </Text>
      <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", borderWidth: StyleSheet.hairlineWidth },
  columnBanner: { borderWidth: StyleSheet.hairlineWidth },
  rowHeader: { flexDirection: "row", alignItems: "center" },
  fill: { flex: 1 },
});

import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { PoolView, ProviderInstance, ProvidersPage } from "@/api";
import { isProviderLimited } from "@/features/ember/runtime";
import { inBackground } from "@/log";
import type { RootScreenProps } from "@/navigation/types";
import { useFailoverHistory, usePatchProvider, usePools, useProviders } from "@/state/queries";
import { minTap, useTheme } from "@/theme";
import { Button, Chip, ErrorState, Icon, ListRow, Loading, PickChip, Screen, Section, Text, Toggle, usePullRefresh } from "@/ui";
import { FailoverTimeline } from "./FailoverTimeline";
import {
  activeFilter,
  authLook,
  checkedLine,
  deviceChoices,
  filtered,
  instanceKey,
  lastChecked,
  readError,
  refusedLine,
  rowLine,
  unreachableLine,
  type DeviceFilter,
} from "./list";
import { poolSummaryLine } from "./pools";
import { ProviderBadge } from "./ProviderBadge";
import { updateBadgeText } from "./registry";
import { useNow } from "./useNow";

/**
 * Settings › Providers: every agent runtime on every device (a Claude login, the ACP agent, an API key), filtered by
 * device; each row its badge, version, login and switch, dimmed while it's off, with its place in the failover order.
 * A switch shows at once and goes back if the server refuses. A row opens its details; "Add provider" opens the wizard.
 */
export function ProvidersScreen({ navigation }: RootScreenProps<"Providers">) {
  const { colors, spacing } = useTheme();
  const providers = useProviders();
  const pools = usePools();
  const failover = useFailoverHistory({ limit: 5 });
  const patch = usePatchProvider();
  const pull = usePullRefresh(() => Promise.all([providers.refetch(), pools.refetch(), failover.refetch()]));
  const now = useNow();
  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [refused, setRefused] = useState<string | null>(null);
  if (providers.isPending) return <Loading />;
  if (providers.isError)
    return <ErrorState message={readError(providers.error)} onRetry={() => inBackground(providers.refetch(), "Providers: refetch")} />;
  const page = providers.data;
  const choices = deviceChoices(page);
  const active = activeFilter(page, filter);
  const shown = filtered(page, filter);
  const shownPools = (pools.data?.pools ?? []).filter((pool) => active === "all" || !pool.device || pool.device === active);
  const recentFailovers = (failover.data?.events ?? []).slice(0, 3);
  const unreachable = unreachableLine(page);
  const toggle = (instance: ProviderInstance, enabled: boolean) => {
    const change = { enabled };
    setRefused(null);
    patch.mutate(
      { device: instance.device, id: instance.id, patch: change },
      { onError: (error) => setRefused(refusedLine(instance, change, error.message)) },
    );
  };
  return (
    <Screen scroll {...pull}>
      <View style={{ gap: spacing.lg }}>
        {choices.length > 2 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            {choices.map((choice) => (
              <PickChip
                key={choice.value}
                label={choice.label}
                selected={choice.value === active}
                onPress={() => setFilter(choice.value)}
                accessibilityLabel={choice.value === "all" ? "Every device" : `Only ${choice.label}`}
              />
            ))}
          </ScrollView>
        ) : null}
        <View style={[styles.line, { gap: spacing.xs, paddingHorizontal: spacing.xs }]}>
          <Icon name="refresh" size={14} color={colors.textSecondary} />
          <Text variant="footnote" tone="secondary" style={styles.grow}>
            {`${checkedLine(lastChecked(page), now)} · pull to check again`}
          </Text>
        </View>
        {unreachable ? (
          <Text variant="footnote" tone="warning" style={{ paddingHorizontal: spacing.xs }}>
            {unreachable}
          </Text>
        ) : null}
        {refused ? (
          <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.xs }} accessibilityLiveRegion="polite">
            {refused}
          </Text>
        ) : null}
        <Section
          title="Providers"
          footer="An instance that's off stays listed but is never picked. The order is the failover order on its device."
        >
          {shown.length === 0 ? (
            <View key="none" style={{ padding: spacing.lg }}>
              <Text tone="secondary">No providers on your devices yet.</Text>
            </View>
          ) : (
            shown.map((instance) => (
              <ProviderRow
                key={instanceKey(instance)}
                page={page}
                instance={instance}
                onToggle={(on) => toggle(instance, on)}
                onOpen={() => navigation.navigate("ProviderDetail", { device: instance.device, id: instance.id, label: instance.label })}
              />
            ))
          )}
        </Section>
        <Button label="Add provider" icon="add" variant="secondary" block onPress={() => navigation.navigate("AddProvider")} />

        <Section
          title="Failover pools"
          footer="Pools let compatible providers share transcripts and fail over automatically on quota cooldowns."
        >
          {shownPools.length === 0 ? (
            <View key="no-pools" style={{ padding: spacing.lg }}>
              <Text tone="secondary">No failover pools configured yet.</Text>
            </View>
          ) : (
            shownPools.map((pool) => {
              const exhausted = isPoolExhausted(pool);
              return (
                <ListRow
                  key={pool.id}
                  title={pool.label}
                  subtitle={poolSummaryLine(pool)}
                  trailing={exhausted ? <Chip label="Exhausted" tone="danger" /> : undefined}
                  onPress={() => navigation.navigate("PoolEditor", { id: pool.id })}
                />
              );
            })
          )}
        </Section>
        <Button label="Add pool" icon="add" variant="secondary" block onPress={() => navigation.navigate("PoolEditor")} />

        <Section title="Recent failovers">
          {recentFailovers.length > 0 ? (
            <View key="timeline" style={{ padding: spacing.md }}>
              <FailoverTimeline
                events={recentFailovers}
                pools={pools.data?.pools}
                instances={page.instances}
                compact
                onPressEvent={(event) => {
                  if (event.poolId) navigation.navigate("PoolEditor", { id: event.poolId });
                }}
              />
            </View>
          ) : (
            <View key="no-failovers" style={{ padding: spacing.lg }}>
              <Text variant="footnote" tone="secondary">
                No recent failover events.
              </Text>
            </View>
          )}
          <ListRow
            key="view-history"
            icon="time-outline"
            title="View failover history"
            onPress={() => navigation.navigate("FailoverHistory")}
          />
        </Section>
      </View>
    </Screen>
  );
}

function isPoolExhausted(pool: PoolView): boolean {
  return (
    pool.enabled && pool.members.length > 0 && pool.members.every((m) => !m.enabled || !m.canWork || isProviderLimited(m.limitedUntil))
  );
}

/** One instance: badge, label, version · driver · device · place, login, and its switch; dimmed while it's off. */
function ProviderRow({
  page,
  instance,
  onToggle,
  onOpen,
}: {
  page: ProvidersPage;
  instance: ProviderInstance;
  onToggle: (on: boolean) => void;
  onOpen: () => void;
}) {
  const { colors, spacing } = useTheme();
  const auth = authLook(instance);
  const line = rowLine(page, instance);
  const updateBadge = updateBadgeText(instance);
  return (
    <View style={[styles.line, { paddingRight: spacing.lg, backgroundColor: colors.surface }]}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={[instance.label, instance.enabled ? null : "off", line, auth.label, updateBadge].filter(Boolean).join(", ")}
        accessibilityHint="Opens its details"
        style={({ pressed }) => [
          styles.line,
          styles.grow,
          {
            gap: spacing.md,
            paddingLeft: spacing.lg,
            paddingRight: spacing.sm,
            paddingVertical: spacing.md,
            minHeight: minTap,
            backgroundColor: pressed ? colors.controlFill : "transparent",
            opacity: instance.enabled ? 1 : 0.55,
          },
        ]}
      >
        <ProviderBadge instance={instance} />
        <View style={[styles.grow, { gap: 3 }]}>
          <Text weight="600" numberOfLines={1}>
            {instance.label}
          </Text>
          <Text variant="footnote" tone="secondary" numberOfLines={1}>
            {line}
          </Text>
          <View style={[styles.line, { gap: spacing.xs, flexWrap: "wrap" }]}>
            {instance.enabled ? null : <Chip label="Off" tone="muted" />}
            <Chip label={auth.label} tone={auth.tone} />
            {updateBadge ? <Chip label={updateBadge} tone="needsYou" /> : null}
          </View>
          {instance.health.error ? (
            <Text variant="caption" tone="danger" numberOfLines={2}>
              {instance.health.error}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Toggle value={instance.enabled} onChange={onToggle} label={`${instance.label}: may be picked`} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center" },
  grow: { flex: 1 },
});

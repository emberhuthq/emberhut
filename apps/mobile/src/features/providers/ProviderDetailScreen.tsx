import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ProviderInstance, ProviderPatch } from "@/api";
import { inBackground } from "@/log";
import type { RootScreenProps } from "@/navigation/types";
import { usePatchProvider, useProviders } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, EmptyState, ErrorState, Icon, ListRow, Loading, Screen, Section, Text, TextField, Toggle, usePullRefresh } from "@/ui";
import { accentSwatches, badgeInk, sameAccent } from "./badge";
import { instanceById } from "./catalog";
import { authLook, checkedLine, deviceLabel, driverLabel, failoverPlace, ordinal, readError, refusedLine, validLabel } from "./list";
import { ProviderBadge } from "./ProviderBadge";
import { useNow } from "./useNow";

/**
 * One provider instance: its badge and name, which can be changed (label, accent), its switch, and what it is: id,
 * driver, device, where its record is kept, its groups and place in the failover order, and its health.
 */
export function ProviderDetailScreen({ route }: RootScreenProps<"ProviderDetail">) {
  const { spacing } = useTheme();
  const { device, id } = route.params;
  const providers = useProviders();
  const patch = usePatchProvider();
  const pull = usePullRefresh(providers.refetch);
  const now = useNow();
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  if (providers.isPending) return <Loading />;
  if (providers.isError)
    return <ErrorState message={readError(providers.error)} onRetry={() => inBackground(providers.refetch(), "Provider: refetch")} />;
  const page = providers.data;
  const instance = instanceById(page, id, device);
  if (!instance || instance.device !== device)
    return <EmptyState title="Not listed any more" message="Its device may be asleep, or it was taken off. Pull to check again." />;

  const send = (change: ProviderPatch, after?: () => void) => {
    setRefused(null);
    patch.mutate(
      { device, id, patch: change },
      { onSuccess: () => after?.(), onError: (error) => setRefused(refusedLine(instance, change, error.message)) },
    );
  };
  const label = draft ?? instance.label;
  const typed = validLabel(label);
  const changed = typed !== null && typed !== instance.label;
  const place = failoverPlace(page, instance);
  const auth = authLook(instance);
  const health = instance.health;
  return (
    <Screen scroll {...pull}>
      <View style={{ gap: spacing.lg }}>
        <View style={[styles.line, { gap: spacing.md, paddingHorizontal: spacing.xs }]}>
          <ProviderBadge instance={instance} size={44} />
          <View style={styles.grow}>
            <Text variant="headline" numberOfLines={2}>
              {instance.label}
            </Text>
            <Text variant="footnote" tone="secondary">
              {`${driverLabel(page, instance.driver)} · ${deviceLabel(instance.device)}`}
            </Text>
          </View>
        </View>

        <Section title="Identity" footer="The label and colour never change its id: sessions and settings keep naming it the same.">
          <View key="label" style={{ padding: spacing.md, gap: spacing.sm }}>
            <Text variant="footnote" tone="secondary">
              Label
            </Text>
            <TextField
              value={label}
              onChangeText={setDraft}
              maxLength={60}
              autoCorrect={false}
              returnKeyType="done"
              accessibilityLabel="Label"
              onSubmitEditing={() => (changed ? send({ label: typed }, () => setDraft(null)) : undefined)}
            />
            {draft !== null && typed === null ? (
              <Text variant="footnote" tone="warning">
                A label is 1 to 60 characters.
              </Text>
            ) : null}
            {changed ? (
              <View style={[styles.line, { gap: spacing.sm }]}>
                <Button label="Save label" loading={patch.isPending} onPress={() => send({ label: typed }, () => setDraft(null))} />
                <Button label="Cancel" variant="plain" onPress={() => setDraft(null)} />
              </View>
            ) : null}
          </View>
          <View key="accent" style={{ padding: spacing.md, gap: spacing.sm }}>
            <Text variant="footnote" tone="secondary">
              Accent colour
            </Text>
            <Swatches instance={instance} onPick={(accent) => send({ accent })} />
          </View>
          <ListRow
            key="enabled"
            title="May be picked"
            subtitle={instance.enabled ? "On: sessions and failover can use it" : "Off: listed, never picked"}
            trailing={<Toggle value={instance.enabled} onChange={(on) => send({ enabled: on })} label="May be picked" />}
          />
        </Section>

        {refused ? (
          <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.xs }} accessibilityLiveRegion="polite">
            {refused}
          </Text>
        ) : null}

        <Section title="What it is">
          <Fact key="id" label="Id" value={instance.id} />
          <Fact key="driver" label="Driver" value={`${driverLabel(page, instance.driver)} (${instance.driver})`} />
          <Fact key="device" label="Device" value={deviceLabel(instance.device)} />
          <Fact
            key="source"
            label="Kept in"
            value={instance.source === "server" ? "The server's accounts" : "The runner's providers file"}
          />
          <Fact
            key="groups"
            label="Groups"
            value={
              (instance.groups ?? []).length === 0
                ? "Any work"
                : `${(instance.groups ?? []).join(", ")}${instance.groupsOnly ? " · only their work" : ""}`
            }
          />
          <Fact
            key="order"
            label="Failover order"
            value={place !== undefined ? `${ordinal(place)} on ${deviceLabel(instance.device)}` : "After the numbered ones"}
          />
        </Section>

        <Section title="Health" footer={checkedLine(health.checkedAt ? Date.parse(health.checkedAt) : undefined, now)}>
          <Fact key="installed" label="Installed" value={health.installed ? "Yes" : "No"} />
          <Fact key="version" label="Version" value={health.version ?? "Not known"} />
          <Fact key="login" label="Login" value={auth.label} />
          {health.error ? <Fact key="error" label="Last error" value={health.error} danger /> : null}
        </Section>
      </View>
    </Screen>
  );
}

/** A label and its value, side by side. */
function Fact({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  const { spacing } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.line, { gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md }]}
    >
      <Text tone="secondary">{label}</Text>
      <Text tone={danger ? "danger" : "primary"} style={[styles.grow, { textAlign: "right" }]} selectable>
        {value}
      </Text>
    </View>
  );
}

/** None, then each accent; the one in use ringed. `""` clears it. */
function Swatches({ instance, onPick }: { instance: ProviderInstance; onPick: (accent: string) => void }) {
  const { colors, spacing } = useTheme();
  const size = 34;
  const none = !instance.accent;
  return (
    <View style={[styles.line, { gap: spacing.sm, flexWrap: "wrap" }]} accessibilityRole="radiogroup" accessibilityLabel="Accent colour">
      <Pressable
        onPress={() => (none ? undefined : onPick(""))}
        accessibilityRole="radio"
        accessibilityState={{ checked: none }}
        accessibilityLabel="No colour"
        style={[
          styles.swatch,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: colors.surfaceRaised,
            borderColor: none ? colors.accent : colors.border,
            borderWidth: none ? 2 : 1,
          },
        ]}
      >
        <Icon name="close" size={14} color={colors.textSecondary} />
      </Pressable>
      {accentSwatches.map((hex) => {
        const on = sameAccent(instance.accent, hex);
        return (
          <Pressable
            key={hex}
            onPress={() => (on ? undefined : onPick(hex))}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`Colour ${hex}`}
            style={[
              styles.swatch,
              {
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: hex,
                borderColor: on ? colors.accent : "transparent",
                borderWidth: 2,
              },
            ]}
          >
            {on ? <Icon name="checkmark" size={16} color={badgeInk(hex)} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center" },
  grow: { flex: 1 },
  swatch: { alignItems: "center", justifyContent: "center" },
});

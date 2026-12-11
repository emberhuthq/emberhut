import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AcpRegistryAgent, ProviderDescriptor, ProvidersPage, SandboxMode } from "@/api";
import { inBackground } from "@/log";
import type { RootScreenProps } from "@/navigation/types";
import { api } from "@/services";
import { useAcpRegistry, useCreateProvider, useProviders } from "@/state/queries";
import { normalizeAcpRegistryQuery, queryKeys } from "@/state/query";
import { minTap, useTheme } from "@/theme";
import { Button, Chip, EmptyState, ErrorState, Icon, KeyboardAvoider, Loading, PickChip, SectionHeading, Text, TextField } from "@/ui";
import {
  accentOf,
  addDevices,
  canAdd,
  createBody,
  descriptorGrid,
  draftId,
  envProblems,
  idProblem,
  labelProblem,
  missingFields,
  newDraft,
  takenIds,
  type ProviderDraft,
} from "./form";
import { deviceLabel, readError } from "./list";
import { ConfigFields, IdentityFields, Problems, Stepper, wizardSteps } from "./ProviderForm";
import {
  cleanVersion,
  distributionLabel,
  externalAgentUrl,
  isRegistryAgentInstalled,
  needsPackageManagerOptIn,
  needsUnverifiedOptIn,
  readRegistryError,
} from "./registry";
import { RegistryAgentIcon, RegistryTrustSheet } from "./RegistryTrustSheet";

/**
 * Settings › Providers › Add provider: a full-height sheet in three steps. 1 Provider: the device to add it on and the
 * driver, from the server's descriptors (featured first, "Show more" for the rest). 2 Identity: label, instance id
 * (derived from the label, `_2` when taken) and accent. 3 Config: the descriptor's fields and its Environment. Add sends
 * it to the device, and the new provider opens.
 */
export function AddProviderScreen({ navigation }: RootScreenProps<"AddProvider">) {
  const providers = useProviders();
  if (providers.isPending) return <Loading />;
  if (providers.isError)
    return <ErrorState message={readError(providers.error)} onRetry={() => inBackground(providers.refetch(), "AddProvider: refetch")} />;
  const devices = addDevices(providers.data);
  if (devices.length === 0)
    return (
      <EmptyState
        icon="hardware-chip-outline"
        title="No device to add it on"
        message="Providers are added on a device that runs OpenSecond's runner. Pair one, then come back."
      />
    );
  return (
    <Wizard
      page={providers.data}
      devices={devices}
      onDone={(device, id, label) => navigation.replace("ProviderDetail", { device, id, label })}
    />
  );
}

/** The wizard itself, once the providers are read. */
function Wizard({
  page,
  devices,
  onDone,
}: {
  page: ProvidersPage;
  devices: string[];
  onDone: (device: string, id: string, label: string) => void;
}) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const create = useCreateProvider();
  const [step, setStep] = useState(0);
  const [device, setDevice] = useState(devices[0]!);
  const [driver, setDriver] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  const [touched, setTouched] = useState(false);
  const [trustTarget, setTrustTarget] = useState<{ agent: AcpRegistryAgent; sandboxAvailable: SandboxMode | null } | null>(null);

  const descriptor = page.descriptors.find((d) => d.driver === driver);
  const taken = takenIds(page, device);
  const id = draft && descriptor ? draftId(draft, taken, descriptor.driver) : "";
  const change = (next: Partial<ProviderDraft>) => setDraft((d) => (d ? { ...d, ...next } : d));

  const pickDriver = (d: ProviderDescriptor) => {
    if (d.driver !== driver || !draft) setDraft(newDraft(d));
    setDriver(d.driver);
    setTouched(false);
    setStep(1);
  };

  const pickLocalAcp = () => {
    const acpDescriptor = page.descriptors.find((d) => d.driver === "acp");
    if (!acpDescriptor || !canAdd(acpDescriptor, page, device)) return;
    const nextDraft = acpDescriptor.driver === driver && draft ? draft : newDraft(acpDescriptor);
    setDraft(nextDraft.label.trim() ? nextDraft : { ...nextDraft, label: "Local ACP" });
    setDriver(acpDescriptor.driver);
    setTouched(false);
    setStep(1);
  };

  const identityProblems =
    draft && descriptor
      ? [
          labelProblem(draft.label),
          idProblem(id, taken, deviceLabel(device)),
          accentOf(draft.accent) === null ? "An accent is #RRGGBB." : null,
        ].filter((p): p is string => p !== null)
      : [];
  const missing = draft && descriptor ? missingFields(descriptor, draft) : [];
  const configProblems = [
    ...(missing.length > 0 ? [`Still needed: ${missing.join(", ")}.`] : []),
    ...(draft && descriptor?.env ? envProblems(draft.env) : []),
  ];

  const next = () => {
    setTouched(true);
    if (step === 1 && identityProblems.length === 0) {
      setTouched(false);
      setStep(2);
    }
  };
  const submit = () => {
    setTouched(true);
    if (!draft || !descriptor || identityProblems.length > 0 || configProblems.length > 0) return;
    create.mutate(createBody(descriptor, draft, device, id), {
      onSuccess: (made) => onDone(made.device, made.id, made.label),
    });
  };

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }} keyboardShouldPersistTaps="handled">
          <Stepper step={step} />
          {step === 0 ? (
            <ProviderStep
              page={page}
              devices={devices}
              device={device}
              onDevice={setDevice}
              driver={driver}
              onPick={pickDriver}
              onLocalAcp={pickLocalAcp}
              onPickRegistryAgent={(agent, sandboxAvailable) => setTrustTarget({ agent, sandboxAvailable })}
            />
          ) : draft && descriptor ? (
            <>
              <View style={[styles.line, { gap: spacing.sm, paddingHorizontal: spacing.xs }]}>
                <Text variant="footnote" tone="secondary" style={styles.grow} numberOfLines={1}>
                  {`${descriptor.label} on ${deviceLabel(device)}`}
                </Text>
              </View>
              {step === 1 ? (
                <IdentityFields
                  draft={draft}
                  onChange={change}
                  id={id}
                  idEditable
                  idProblem={touched || draft.id !== null ? idProblem(id, taken, deviceLabel(device)) : null}
                  labelProblem={touched ? labelProblem(draft.label) : null}
                  accentProblem={accentOf(draft.accent) === null ? "An accent is #RRGGBB." : null}
                />
              ) : (
                <ConfigFields descriptor={descriptor} draft={draft} onChange={change} />
              )}
              {step === 2 && touched ? <Problems lines={configProblems} /> : null}
              {create.isError ? (
                <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.xs }} accessibilityLiveRegion="polite">
                  {`Not added: ${create.error.message}`}
                </Text>
              ) : null}
            </>
          ) : null}
        </ScrollView>
        {step > 0 ? (
          <View
            style={[
              styles.footer,
              {
                gap: spacing.sm,
                padding: spacing.md,
                paddingBottom: insets.bottom + spacing.md,
                borderTopColor: colors.border,
                backgroundColor: colors.surface,
              },
            ]}
          >
            <Button label="Back" variant="secondary" onPress={() => setStep(step - 1)} disabled={create.isPending} />
            <View style={styles.grow}>
              {step < wizardSteps.length - 1 ? (
                <Button label="Next" block onPress={next} />
              ) : (
                <Button label="Add provider" block onPress={submit} loading={create.isPending} />
              )}
            </View>
          </View>
        ) : null}
      </KeyboardAvoider>
      <RegistryTrustSheet
        visible={trustTarget !== null}
        mode="install"
        device={device}
        agent={trustTarget?.agent ?? null}
        sandboxAvailable={trustTarget?.sandboxAvailable ?? null}
        onClose={() => setTrustTarget(null)}
        onDone={(made) => {
          setTrustTarget(null);
          onDone(made.device, made.id, made.label);
        }}
      />
    </View>
  );
}

/** Step 1: the device to add it on, the drivers as cards, a Local ACP command shortcut, and the ACP Registry catalog. */
function ProviderStep({
  page,
  devices,
  device,
  onDevice,
  driver,
  onPick,
  onLocalAcp,
  onPickRegistryAgent,
}: {
  page: ProvidersPage;
  devices: string[];
  device: string;
  onDevice: (device: string) => void;
  driver: string | null;
  onPick: (descriptor: ProviderDescriptor) => void;
  onLocalAcp: () => void;
  onPickRegistryAgent: (agent: AcpRegistryAgent, sandboxAvailable: SandboxMode | null) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const queryClient = useQueryClient();
  const grid = descriptorGrid(page.descriptors);
  const [more, setMore] = useState(grid.featured.every((d) => d.driver !== driver) && grid.more.some((d) => d.driver === driver));
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const shown = more ? [...grid.featured, ...grid.more] : grid.featured;
  const acpDescriptor = page.descriptors.find((d) => d.driver === "acp");
  const registry = useAcpRegistry({ q: search, device }, true);
  const agents = registry.data?.agents ?? [];

  const refreshRegistry = () => {
    if (refreshing) return;
    setRefreshing(true);
    inBackground(
      api.providers
        .registry({ q: search, device, refresh: true })
        .then((fresh) => {
          queryClient.setQueryData(queryKeys.acpRegistry(normalizeAcpRegistryQuery({ q: search, device })), fresh);
        })
        .finally(() => setRefreshing(false)),
      "AddProvider: refreshRegistry",
    );
  };

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.sm }}>
        <Text variant="footnote" weight="600" tone="secondary" style={{ paddingHorizontal: spacing.xs }}>
          {`Add on: ${deviceLabel(device)}`}
        </Text>
        {devices.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            {devices.map((d) => (
              <PickChip
                key={d}
                label={deviceLabel(d)}
                icon="hardware-chip-outline"
                selected={d === device}
                onPress={() => onDevice(d)}
                accessibilityLabel={`Add on ${deviceLabel(d)}`}
              />
            ))}
          </ScrollView>
        ) : null}
      </View>
      <View style={{ gap: spacing.sm }}>
        {shown.map((d) => (
          <DriverCard
            key={d.driver}
            descriptor={d}
            picked={d.driver === driver}
            allowed={canAdd(d, page, device)}
            onPress={() => onPick(d)}
          />
        ))}
        {acpDescriptor ? (
          <Button
            label="Local ACP command"
            icon="terminal-outline"
            variant="secondary"
            block
            disabled={!canAdd(acpDescriptor, page, device)}
            onPress={onLocalAcp}
          />
        ) : null}
      </View>
      {grid.more.length > 0 ? (
        <Button label={more ? "Show fewer" : `Show more (${grid.more.length})`} variant="plain" onPress={() => setMore(!more)} />
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <View style={[styles.line, { gap: spacing.sm, paddingHorizontal: spacing.xs }]}>
          <SectionHeading style={styles.grow}>ACP Registry</SectionHeading>
          <Pressable
            onPress={refreshRegistry}
            disabled={refreshing}
            accessibilityRole="button"
            accessibilityLabel="Refresh ACP Registry"
            hitSlop={8}
            style={({ pressed }) => [styles.line, { gap: 4, opacity: refreshing || pressed ? 0.5 : 1 }]}
          >
            {refreshing ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Icon name="refresh-outline" size={16} color={colors.accent} />
            )}
            <Text variant="footnote" weight="600" tone="accent">
              Refresh
            </Text>
          </Pressable>
        </View>

        <TextField
          value={search}
          onChangeText={setSearch}
          placeholder="Search ACP Registry…"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          accessibilityLabel="Search ACP Registry"
        />

        {registry.data?.stale ? (
          <Text variant="caption" tone="warning" style={{ paddingHorizontal: spacing.xs }}>
            Showing cached registry results while offline.
          </Text>
        ) : null}

        {registry.isPending ? (
          <View style={[styles.line, { gap: spacing.sm, padding: spacing.md }]}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text variant="footnote" tone="secondary">
              Loading ACP Registry…
            </Text>
          </View>
        ) : registry.isError && !registry.data ? (
          <View
            style={{
              gap: spacing.sm,
              padding: spacing.md,
              borderRadius: radius.lg,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: StyleSheet.hairlineWidth,
            }}
          >
            <Text variant="footnote" tone="danger">
              {readRegistryError(registry.error)}
            </Text>
            <Button label="Try again" variant="secondary" onPress={() => inBackground(registry.refetch(), "AddProvider: retryRegistry")} />
          </View>
        ) : agents.length === 0 ? (
          <View
            style={{
              padding: spacing.md,
              borderRadius: radius.lg,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: StyleSheet.hairlineWidth,
            }}
          >
            <Text variant="footnote" tone="secondary">
              {search.trim()
                ? `No registry agents match "${search.trim()}".`
                : "No compatible ACP Registry agents available for this device."}
            </Text>
          </View>
        ) : (
          <View style={{ gap: spacing.sm }}>
            {agents.map((agent) => (
              <RegistryAgentRow
                key={agent.id}
                agent={agent}
                added={isRegistryAgentInstalled(page, device, agent.id)}
                onAdd={() => onPickRegistryAgent(agent, registry.data?.sandboxAvailable ?? null)}
              />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

/** One ACP Registry agent card: icon/initials, version, distribution & integrity chips, external link, and Add button. */
function RegistryAgentRow({ agent, added, onAdd }: { agent: AcpRegistryAgent; added: boolean; onAdd: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const extUrl = externalAgentUrl(agent);
  const unverified = needsUnverifiedOptIn(agent);
  const pkg = needsPackageManagerOptIn(agent);
  return (
    <View
      style={{
        gap: spacing.sm,
        padding: spacing.md,
        borderRadius: radius.lg,
        backgroundColor: colors.surface,
        borderColor: colors.border,
        borderWidth: StyleSheet.hairlineWidth,
      }}
    >
      <View style={[styles.line, { gap: spacing.md }]}>
        <RegistryAgentIcon name={agent.name} icon={agent.icon} size={36} />
        <View style={[styles.grow, { gap: 2 }]}>
          <View style={[styles.line, { gap: spacing.xs, flexWrap: "wrap" }]}>
            <Text weight="600" numberOfLines={1}>
              {agent.name}
            </Text>
            <Text variant="caption" tone="secondary">
              {`v${cleanVersion(agent.version)}`}
            </Text>
          </View>
          {agent.authors && agent.authors.length > 0 ? (
            <Text variant="caption" tone="tertiary" numberOfLines={1}>
              {agent.authors.join(", ")}
            </Text>
          ) : null}
        </View>
        {extUrl ? (
          <Pressable
            onPress={() => inBackground(Linking.openURL(extUrl), "AddProvider: openExternalLink")}
            accessibilityRole="link"
            accessibilityLabel={`Open ${agent.name} website`}
            hitSlop={8}
            style={({ pressed }) => [styles.linkButton, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Icon name="open-outline" size={18} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      {agent.description ? (
        <Text variant="footnote" tone="secondary" numberOfLines={2}>
          {agent.description}
        </Text>
      ) : null}
      <View style={[styles.line, { justifyContent: "space-between", gap: spacing.sm }]}>
        <View style={[styles.line, styles.grow, { gap: spacing.xs, flexWrap: "wrap" }]}>
          <Chip label={distributionLabel(agent.distribution)} tone="muted" />
          {unverified ? (
            <Chip label="Unverified" tone="warning" icon="warning-outline" />
          ) : pkg ? (
            <Chip label="Package" tone="warning" />
          ) : (
            <Chip label="SHA-256" tone="done" icon="shield-checkmark-outline" />
          )}
        </View>
        <Button label={added ? "Added" : "Add"} variant={added ? "secondary" : "primary"} disabled={added} onPress={onAdd} />
      </View>
    </View>
  );
}

/** A driver as a card: its label and description; greyed when the device already has its only instance. */
function DriverCard({
  descriptor,
  picked,
  allowed,
  onPress,
}: {
  descriptor: ProviderDescriptor;
  picked: boolean;
  allowed: boolean;
  onPress: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!allowed}
      accessibilityRole="button"
      accessibilityState={{ selected: picked, disabled: !allowed }}
      accessibilityLabel={`${descriptor.label}. ${descriptor.description ?? ""}`}
      style={({ pressed }) => [
        styles.card,
        {
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: radius.lg,
          backgroundColor: pressed ? colors.controlFill : colors.surface,
          borderColor: picked ? colors.accent : colors.border,
          borderWidth: picked ? 2 : StyleSheet.hairlineWidth,
          opacity: allowed ? 1 : 0.5,
          minHeight: minTap + 16,
        },
      ]}
    >
      <View style={[styles.grow, { gap: 2 }]}>
        <Text weight="600">{descriptor.label}</Text>
        {descriptor.description ? (
          <Text variant="footnote" tone="secondary">
            {descriptor.description}
          </Text>
        ) : null}
        {!allowed ? (
          <Text variant="caption" tone="warning">
            This device already has one.
          </Text>
        ) : null}
      </View>
      <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  line: { flexDirection: "row", alignItems: "center" },
  grow: { flex: 1 },
  card: { flexDirection: "row", alignItems: "center" },
  linkButton: { minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" },
  footer: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
});

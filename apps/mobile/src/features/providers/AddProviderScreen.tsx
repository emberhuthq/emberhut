import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProviderDescriptor, ProvidersPage } from "@/api";
import { inBackground } from "@/log";
import type { RootScreenProps } from "@/navigation/types";
import { useCreateProvider, useProviders } from "@/state/queries";
import { minTap, useTheme } from "@/theme";
import { Button, EmptyState, ErrorState, Icon, KeyboardAvoider, Loading, PickChip, Text } from "@/ui";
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
        message="Providers are added on a device that runs Emberhut's runner. Pair one, then come back."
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
            <ProviderStep page={page} devices={devices} device={device} onDevice={setDevice} driver={driver} onPick={pickDriver} />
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
    </View>
  );
}

/** Step 1: the device to add it on, and the drivers as cards (featured first; the rest behind "Show more"). */
function ProviderStep({
  page,
  devices,
  device,
  onDevice,
  driver,
  onPick,
}: {
  page: ProvidersPage;
  devices: string[];
  device: string;
  onDevice: (device: string) => void;
  driver: string | null;
  onPick: (descriptor: ProviderDescriptor) => void;
}) {
  const { spacing } = useTheme();
  const grid = descriptorGrid(page.descriptors);
  const [more, setMore] = useState(grid.featured.every((d) => d.driver !== driver) && grid.more.some((d) => d.driver === driver));
  const shown = more ? [...grid.featured, ...grid.more] : grid.featured;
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
      </View>
      {grid.more.length > 0 ? (
        <Button label={more ? "Show fewer" : `Show more (${grid.more.length})`} variant="plain" onPress={() => setMore(!more)} />
      ) : null}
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
  footer: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
});

import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProviderDescriptor, ProviderInstance } from "@/api";
import { inBackground } from "@/log";
import type { RootScreenProps } from "@/navigation/types";
import { useProviders, useWriteProvider } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, EmptyState, ErrorState, KeyboardAvoider, Loading, Text } from "@/ui";
import { instanceById } from "./catalog";
import { accentOf, draftOf, editable, emptyWrite, envProblems, labelProblem, missingFields, writeBody, type ProviderDraft } from "./form";
import { readError } from "./list";
import { ConfigFields, IdentityFields, Problems } from "./ProviderForm";

/**
 * A provider's Edit configuration: its Identity (label and accent; the id never changes) and the same Config form the
 * wizard has, filled with what it has now. A secret is never filled in: it says "Set · hint", and anything typed
 * replaces it. Save sends only what changed (`PUT /api/providers/{device}/{id}`).
 */
export function EditProviderScreen({ navigation, route }: RootScreenProps<"EditProvider">) {
  const { device, id } = route.params;
  const providers = useProviders();
  if (providers.isPending) return <Loading />;
  if (providers.isError)
    return <ErrorState message={readError(providers.error)} onRetry={() => inBackground(providers.refetch(), "EditProvider: refetch")} />;
  const instance = instanceById(providers.data, id, device);
  const descriptor = providers.data.descriptors.find((d) => d.driver === instance?.driver);
  if (!instance || instance.device !== device)
    return <EmptyState title="Not listed any more" message="Its device may be asleep, or it was taken off." />;
  if (!editable(instance) || !descriptor)
    return <EmptyState title="Read-only here" message="The server keeps this one: it is changed on the server, not from the app." />;
  return <EditForm key={`${device}/${id}`} descriptor={descriptor} instance={instance} onDone={() => navigation.goBack()} />;
}

/** The form itself, once the instance and its driver are known. */
function EditForm({ descriptor, instance, onDone }: { descriptor: ProviderDescriptor; instance: ProviderInstance; onDone: () => void }) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const write = useWriteProvider();
  const [draft, setDraft] = useState<ProviderDraft>(() => draftOf(descriptor, instance));
  const [touched, setTouched] = useState(false);
  const change = (next: Partial<ProviderDraft>) => setDraft((d) => ({ ...d, ...next }));
  const missing = missingFields(descriptor, draft, instance);
  const problems = [
    labelProblem(draft.label),
    accentOf(draft.accent) === null ? "An accent is #RRGGBB." : null,
    missing.length > 0 ? `Still needed: ${missing.join(", ")}.` : null,
    ...(descriptor.env ? envProblems(draft.env) : []),
  ].filter((p): p is string => p !== null);
  const body = writeBody(descriptor, draft, instance);
  const save = () => {
    setTouched(true);
    if (problems.length > 0) return;
    if (emptyWrite(body)) return onDone();
    write.mutate({ device: instance.device, id: instance.id, write: body }, { onSuccess: onDone });
  };
  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }} keyboardShouldPersistTaps="handled">
          <IdentityFields
            draft={draft}
            onChange={change}
            id={instance.id}
            idEditable={false}
            idProblem={null}
            labelProblem={touched ? labelProblem(draft.label) : null}
            accentProblem={accentOf(draft.accent) === null ? "An accent is #RRGGBB." : null}
          />
          <ConfigFields descriptor={descriptor} draft={draft} instance={instance} onChange={change} />
          {touched ? <Problems lines={problems} /> : null}
          {write.isError ? (
            <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.xs }} accessibilityLiveRegion="polite">
              {`Not saved: ${write.error.message}`}
            </Text>
          ) : null}
        </ScrollView>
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
          <Button label="Cancel" variant="secondary" onPress={onDone} disabled={write.isPending} />
          <View style={styles.grow}>
            <Button label={emptyWrite(body) ? "Done" : "Save"} block onPress={save} loading={write.isPending} />
          </View>
        </View>
      </KeyboardAvoider>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  footer: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
});

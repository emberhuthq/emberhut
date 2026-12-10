import { useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SvgUri } from "react-native-svg";
import type { AcpRegistryAgent, ProviderInstance, SandboxMode } from "@/api";
import { inBackground } from "@/log";
import { useInstallRegistryProvider, useUpdateRegistryProvider } from "@/state/queries";
import { minTap, useTheme } from "@/theme";
import { Button, Icon, ListRow, PickChip, Section, Text, Toggle } from "@/ui";
import { initialsOf } from "./badge";
import { deviceLabel } from "./list";
import {
  SANDBOX_CHOICES,
  canInstallRegistryAgent,
  cleanVersion,
  distributionLabel,
  externalAgentUrl,
  isTrustedCdnIcon,
  needsPackageManagerOptIn,
  needsUnverifiedOptIn,
  sandboxLabel,
} from "./registry";

export interface RegistryTrustSheetProps {
  visible: boolean;
  mode: "install" | "update";
  device: string;
  agent: AcpRegistryAgent | null;
  /** Installed instance being updated when `mode === "update"`. */
  instance?: ProviderInstance | null;
  /** OS sandbox detected on the target runner, if known. */
  sandboxAvailable?: SandboxMode | null;
  /** True while fetching fresh registry details in update mode. */
  loadingAgent?: boolean;
  onClose: () => void;
  onDone: (instance: ProviderInstance) => void;
}

/**
 * Full-height Trust Sheet modal for reviewing an ACP Registry agent's provenance, SHA-256 verification, safety
 * opt-ins, and sandbox policy before recording an owner-only `install_agent` approval in Proof.
 */
export function RegistryTrustSheet({
  visible,
  mode,
  device,
  agent,
  instance,
  sandboxAvailable,
  loadingAgent = false,
  onClose,
  onDone,
}: RegistryTrustSheetProps) {
  const modalKey = `${mode}:${device}:${instance?.id ?? ""}:${agent?.id ?? ""}:${agent?.version ?? ""}`;
  return (
    <Modal visible={visible && agent !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {visible && agent ? (
        <TrustSheetBody
          key={modalKey}
          mode={mode}
          device={device}
          agent={agent}
          instance={instance}
          sandboxAvailable={sandboxAvailable}
          loadingAgent={loadingAgent}
          onClose={onClose}
          onDone={onDone}
        />
      ) : null}
    </Modal>
  );
}

/** Renders a trusted `cdn.agentclientprotocol.com` icon (SVG or raster), falling back to initials if untrusted or failed. */
export function RegistryAgentIcon({ name, icon, size = 36 }: { name: string; icon?: string | null; size?: number }) {
  const { colors } = useTheme();
  const trusted = isTrustedCdnIcon(icon) ? icon!.trim() : null;
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = failedUri !== null && failedUri === trusted;
  const isSvg = Boolean(trusted && /\.svg(?:$|[?#])/i.test(trusted));
  const initials = initialsOf(name);
  const boxStyle = {
    width: size,
    height: size,
    borderRadius: Math.round(size / 4),
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden" as const,
  };
  if (trusted && !failed) {
    return (
      <View style={boxStyle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {isSvg ? (
          <SvgUri uri={trusted} width={size - 8} height={size - 8} onError={() => setFailedUri(trusted)} />
        ) : (
          <Image
            source={{ uri: trusted }}
            style={{ width: size - 8, height: size - 8 }}
            resizeMode="contain"
            onError={() => setFailedUri(trusted)}
          />
        )}
      </View>
    );
  }
  return (
    <View style={boxStyle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text
        weight="700"
        style={{ color: colors.textSecondary, fontSize: Math.round(size * 0.38), lineHeight: Math.round(size * 0.48) }}
        numberOfLines={1}
        allowFontScaling={false}
      >
        {initials}
      </Text>
    </View>
  );
}

function TrustSheetBody({
  mode,
  device,
  agent,
  instance,
  sandboxAvailable,
  loadingAgent,
  onClose,
  onDone,
}: Omit<RegistryTrustSheetProps, "visible" | "agent"> & { agent: AcpRegistryAgent }) {
  const { colors, radius, spacing } = useTheme();
  const install = useInstallRegistryProvider();
  const update = useUpdateRegistryProvider();
  const [sandbox, setSandbox] = useState<SandboxMode>(() => instance?.registry?.sandbox ?? "auto");
  const [allowUnverified, setAllowUnverified] = useState(false);
  const [allowPackageManagers, setAllowPackageManagers] = useState(false);

  const busy = install.isPending || update.isPending;
  const unverifiedRequired = needsUnverifiedOptIn(agent);
  const packageRequired = needsPackageManagerOptIn(agent);
  const optInsSatisfied = canInstallRegistryAgent(agent, { allowUnverified, allowPackageManagers });
  const canSubmit = !busy && !loadingAgent && optInsSatisfied;
  const mutationError = (mode === "update" ? update.error : install.error)?.message ?? null;

  const targetLabel = deviceLabel(device);
  const versionText =
    mode === "update" && instance?.registry
      ? `v${cleanVersion(instance.registry.installedVersion)} \u2192 v${cleanVersion(agent.version)}`
      : `v${cleanVersion(agent.version)}`;
  const extUrl = externalAgentUrl(agent);
  const envRequested = agent.envNames ?? [];
  const verifiedSha = agent.distribution === "binary" && agent.integrity !== "unverified" && agent.sha256 ? agent.sha256 : null;

  const handleClose = () => {
    if (!busy) onClose();
  };

  const submit = () => {
    if (!canSubmit) return;
    if (mode === "update" && instance) {
      update.mutate(
        {
          device,
          id: instance.id,
          request: {
            version: agent.version,
            sandbox,
            ...(allowUnverified ? { allowUnverified: true } : {}),
            ...(allowPackageManagers ? { allowPackageManagers: true } : {}),
          },
        },
        { onSuccess: onDone },
      );
      return;
    }
    install.mutate(
      {
        device,
        request: {
          agentId: agent.id,
          version: agent.version,
          sandbox,
          ...(allowUnverified ? { allowUnverified: true } : {}),
          ...(allowPackageManagers ? { allowPackageManagers: true } : {}),
        },
      },
      { onSuccess: onDone },
    );
  };

  const primaryLabel = mode === "update" ? `Update on ${targetLabel}` : `Install on ${targetLabel}`;
  const sandboxFooter = sandboxAvailable
    ? `Detected on ${targetLabel}: ${sandboxLabel(sandboxAvailable)}.`
    : "Auto uses Linux bwrap or macOS sandbox-exec when available.";

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.background }]} edges={["top", "bottom"]}>
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <Text variant="headline" accessibilityRole="header" style={styles.grow} numberOfLines={1}>
          {mode === "update" ? "Review update" : "Review ACP agent"}
        </Text>
        <Pressable
          onPress={handleClose}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          style={({ pressed }) => [styles.closeBtn, { opacity: busy ? 0.4 : pressed ? 0.65 : 1 }]}
        >
          <Icon name="close" size={22} color={colors.textSecondary} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }} keyboardShouldPersistTaps="handled">
        <View style={[styles.row, { gap: spacing.md, paddingHorizontal: spacing.xs }]}>
          <RegistryAgentIcon name={agent.name} icon={agent.icon} size={48} />
          <View style={[styles.grow, { gap: 2 }]}>
            <Text variant="headline" numberOfLines={2}>
              {agent.name}
            </Text>
            <Text variant="footnote" tone="secondary" selectable>
              {versionText}
            </Text>
            {agent.description ? (
              <Text variant="footnote" tone="secondary" style={{ marginTop: 2 }}>
                {agent.description}
              </Text>
            ) : null}
          </View>
        </View>

        {loadingAgent ? (
          <View style={[styles.row, { gap: spacing.sm, paddingHorizontal: spacing.xs }]}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text variant="footnote" tone="secondary">
              Loading latest registry details…
            </Text>
          </View>
        ) : null}

        <Section title="Provenance">
          {agent.authors && agent.authors.length > 0 ? <FactRow key="authors" label="Authors" value={agent.authors.join(", ")} /> : null}
          {agent.license ? <FactRow key="license" label="License" value={agent.license} /> : null}
          <FactRow key="distribution" label="Distribution" value={distributionLabel(agent.distribution)} />
          <View key="artifact" style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.xs }}>
            <Text variant="footnote" tone="secondary">
              Artifact
            </Text>
            <Text variant="footnote" selectable>
              {agent.artifact}
            </Text>
          </View>
          <View key="integrity" style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.xs }}>
            <View style={[styles.row, { gap: spacing.xs }]}>
              <Icon
                name={verifiedSha ? "shield-checkmark-outline" : "warning-outline"}
                size={16}
                color={verifiedSha ? colors.done : colors.warning}
              />
              <Text variant="footnote" weight="600" tone={verifiedSha ? "done" : "warning"}>
                {verifiedSha
                  ? "Verified SHA-256"
                  : unverifiedRequired
                    ? "Unverified binary — missing SHA-256"
                    : `Package manager (${agent.distribution})`}
              </Text>
            </View>
            {verifiedSha ? (
              <Text variant="caption" tone="secondary" selectable>
                {verifiedSha}
              </Text>
            ) : unverifiedRequired ? (
              <Text variant="caption" tone="warning">
                No SHA-256 checksum was provided by the registry for this archive.
              </Text>
            ) : (
              <Text variant="caption" tone="warning">
                {agent.distribution === "npx"
                  ? "Installed via npm --ignore-scripts without a binary SHA-256 checksum."
                  : "Installed via uv tool install without a binary SHA-256 checksum."}
              </Text>
            )}
          </View>
          <FactRow key="env" label="Environment requested" value={envRequested.length > 0 ? envRequested.join(", ") : "None"} />
          {extUrl ? (
            <ListRow
              key="website"
              icon="open-outline"
              title="Website"
              subtitle={extUrl}
              onPress={() => inBackground(Linking.openURL(extUrl), "RegistryTrustSheet: openLink")}
            />
          ) : null}
        </Section>

        <Section title="Sandbox" footer={sandboxFooter}>
          <ScrollView
            key="sandbox-chips"
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.sm, padding: spacing.md }}
          >
            {SANDBOX_CHOICES.map((choice) => (
              <PickChip
                key={choice.value}
                label={choice.label}
                selected={sandbox === choice.value}
                check
                onPress={() => setSandbox(choice.value)}
                accessibilityLabel={`Sandbox: ${choice.label}`}
              />
            ))}
          </ScrollView>
        </Section>

        {unverifiedRequired || packageRequired ? (
          <Section title="Safety opt-in">
            {unverifiedRequired ? (
              <View
                key="unverified-toggle"
                style={[styles.toggleRow, { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.md }]}
              >
                <View style={[styles.grow, { gap: 2 }]}>
                  <Text>Install without SHA-256 verification</Text>
                  <Text variant="caption" tone="warning">
                    Required because this binary lacks a registry checksum.
                  </Text>
                </View>
                <Toggle
                  value={allowUnverified}
                  onChange={setAllowUnverified}
                  label="Install without SHA-256 verification"
                  disabled={busy}
                />
              </View>
            ) : null}
            {packageRequired ? (
              <View
                key="pkg-toggle"
                style={[styles.toggleRow, { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.md }]}
              >
                <View style={[styles.grow, { gap: 2 }]}>
                  <Text>Allow package manager (--ignore-scripts)</Text>
                  <Text variant="caption" tone="warning">
                    {`Installs pinned ${agent.distribution} package on ${targetLabel}.`}
                  </Text>
                </View>
                <Toggle
                  value={allowPackageManagers}
                  onChange={setAllowPackageManagers}
                  label="Allow package manager (--ignore-scripts)"
                  disabled={busy}
                />
              </View>
            ) : null}
          </Section>
        ) : null}

        <View
          style={[
            styles.notice,
            {
              gap: spacing.sm,
              padding: spacing.md,
              borderRadius: radius.lg,
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          <Icon name="shield-checkmark-outline" size={18} color={colors.accent} />
          <Text variant="footnote" tone="secondary" style={styles.grow}>
            Recorded as an owner-only install_agent approval in Proof.
          </Text>
        </View>

        {mutationError ? (
          <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.xs }} accessibilityLiveRegion="polite">
            {mutationError}
          </Text>
        ) : null}
      </ScrollView>

      <View
        style={[
          styles.footer,
          {
            gap: spacing.sm,
            padding: spacing.md,
            borderTopColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <Button label="Cancel" variant="secondary" onPress={handleClose} disabled={busy} />
        <View style={styles.grow}>
          <Button label={primaryLabel} block disabled={!canSubmit} loading={busy} onPress={submit} />
        </View>
      </View>
    </SafeAreaView>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  const { spacing } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.row, { gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md }]}
    >
      <Text tone="secondary">{label}</Text>
      <Text style={[styles.grow, { textAlign: "right" }]} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center" },
  toggleRow: { flexDirection: "row", alignItems: "center", minHeight: minTap },
  header: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  closeBtn: { minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" },
  notice: { flexDirection: "row", alignItems: "center", borderWidth: StyleSheet.hairlineWidth },
  footer: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
});

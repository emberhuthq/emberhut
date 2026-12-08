import * as Haptics from "expo-haptics";
import { useState } from "react";
import { View } from "react-native";
import type { FocusConfigView, FocusReadingMode } from "@/api";
import { inBackground } from "@/log";
import { useFocusConfig, useSetFocusConfig, useTestFocusConfig } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, Chip, ErrorState, Icon, ListRow, Loading, Screen, Section, Text, TextField, usePullRefresh } from "@/ui";
import {
  canPick,
  customComplete,
  draftFrom,
  focusBadge,
  focusExplainer,
  keyLine,
  modeOptions,
  testLine,
  updateFor,
  type CustomDraft,
} from "./focus";

/** Settings › Connections › Focus: what it is, how it stands, the way it reads messages, and a test. */
export function FocusScreen() {
  const config = useFocusConfig();
  const pull = usePullRefresh(config.refetch);
  if (config.isPending) return <Loading />;
  if (config.isError) return <ErrorState message={config.error.message} onRetry={() => inBackground(config.refetch(), "Focus: refetch")} />;
  return (
    <Screen scroll {...pull}>
      <FocusSettings config={config.data} />
    </Screen>
  );
}

function FocusSettings({ config }: { config: FocusConfigView }) {
  const { colors, spacing } = useTheme();
  const save = useSetFocusConfig();
  const test = useTestFocusConfig();
  const [picked, setPicked] = useState<FocusReadingMode | null>(null);
  const [draft, setDraft] = useState<CustomDraft>(() => draftFrom(config));
  const mode = picked ?? config.mode;
  const badge = focusBadge(config.status);
  const result = test.data ? testLine(test.data) : null;

  const pick = (next: FocusReadingMode) => {
    inBackground(Haptics.selectionAsync(), "Focus: pick");
    setPicked(next);
    test.reset();
    if (next !== config.mode && canPick(next, draft)) save.mutate(updateFor(next, draft));
  };
  const edit = (change: Partial<CustomDraft>) => {
    setDraft((before) => ({ ...before, ...change }));
    test.reset();
  };

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.xs }}>
        <Text>{focusExplainer[0]}</Text>
        <Text tone="secondary">{focusExplainer[1]}</Text>
      </View>

      <View style={{ gap: spacing.xs }}>
        <Chip label={badge.label} tone={badge.tone} accessibilityLabel={`Focus now: ${badge.label}`} />
        {badge.hint ? (
          <Text variant="footnote" tone="warning">
            {badge.hint}
          </Text>
        ) : null}
      </View>

      <Section
        title="How Focus reads your messages"
        footer={config.setByServer ? "Your Home computer was started with its own setting for this." : undefined}
      >
        {modeOptions.map((option) => (
          <ListRow
            key={option.mode}
            title={option.label}
            subtitle={option.mode === "auto_lite" && !config.signedIn ? `${option.line} You're not signed in yet.` : option.line}
            onPress={() => pick(option.mode)}
            opens={false}
            trailing={mode === option.mode ? <Icon name="checkmark" size={20} color={colors.accent} /> : undefined}
          />
        ))}
      </Section>

      {mode === "custom_endpoint" ? (
        <CustomForm
          draft={draft}
          keySaved={keyLine(config)}
          busy={save.isPending}
          onEdit={edit}
          onSave={() => save.mutate(updateFor("custom_endpoint", draft))}
        />
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <Button
          label="Test"
          variant="secondary"
          icon="pulse-outline"
          loading={test.isPending}
          disabled={!canPick(mode, draft)}
          onPress={() => test.mutate(updateFor(mode, draft))}
        />
        {result ? (
          <Text variant="footnote" tone={result.tone} accessibilityLiveRegion="polite">
            {result.text}
          </Text>
        ) : test.isError ? (
          <Text variant="footnote" tone="danger">
            {test.error.message}
          </Text>
        ) : null}
        {save.isError ? (
          <Text variant="footnote" tone="danger">
            {save.error.message}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** A model of your own: its address, its name, and a key that is only ever written. */
function CustomForm({
  draft,
  keySaved,
  busy,
  onEdit,
  onSave,
}: {
  draft: CustomDraft;
  keySaved: string;
  busy: boolean;
  onEdit: (change: Partial<CustomDraft>) => void;
  onSave: () => void;
}) {
  const { spacing } = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="caption" tone="tertiary">
        ADDRESS
      </Text>
      <TextField
        value={draft.url}
        onChangeText={(url) => onEdit({ url })}
        placeholder="https://example.com/v1/chat/completions"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="Model address"
      />
      <Text variant="caption" tone="tertiary">
        MODEL
      </Text>
      <TextField
        value={draft.model}
        onChangeText={(model) => onEdit({ model })}
        placeholder="Model name"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Model name"
      />
      <Text variant="caption" tone="tertiary">
        KEY
      </Text>
      <TextField
        value={draft.key}
        onChangeText={(key) => onEdit({ key })}
        placeholder="Key"
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        accessibilityLabel="Model key"
      />
      <Text variant="footnote" tone="secondary">
        {keySaved}
      </Text>
      <Button label="Save" loading={busy} disabled={!customComplete(draft)} onPress={onSave} />
    </View>
  );
}

import * as Haptics from "expo-haptics";
import { useState } from "react";
import { View } from "react-native";
import type { BuiltinAiMode, BuiltinAiView } from "@/api";
import { inBackground } from "@/log";
import { useBuiltinAi, useSetBuiltinAi, useTestBuiltinAi } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, Chip, Icon, ListRow, Section, Text, TextField } from "@/ui";
import {
  builtinAiChoices,
  builtinAiSubtitle,
  builtinAiTitle,
  canPick,
  customComplete,
  draftFrom,
  hintLine,
  keyLine,
  testLine,
  updateFor,
  type CustomDraft,
} from "./builtinAi";

/**
 * Settings › Privacy › Built-in AI & Privacy: how the built-in services run, picked once for all of them, with one test.
 * `highlight` rings it when a link (Focus's, or search) opened the group to show it.
 */
export function BuiltinAiSection({ highlight = false }: { highlight?: boolean }) {
  const { colors, radius, spacing } = useTheme();
  const view = useBuiltinAi();
  const ring = highlight ? { borderWidth: 2, borderColor: colors.accent, borderRadius: radius.lg, padding: spacing.sm } : null;
  return (
    <View style={ring} accessibilityLabel={builtinAiTitle}>
      {view.data ? (
        <BuiltinAiCard view={view.data} />
      ) : (
        <Section title={builtinAiTitle} subtitle={builtinAiSubtitle}>
          <ListRow
            key="state"
            icon="sparkles-outline"
            title={view.isError ? "Couldn't read this setting" : "Looking…"}
            subtitle={view.isError ? view.error.message : undefined}
            onPress={view.isError ? () => inBackground(view.refetch(), "Built-in AI: refetch") : undefined}
            opens={false}
          />
        </Section>
      )}
    </View>
  );
}

function BuiltinAiCard({ view }: { view: BuiltinAiView }) {
  const { colors, spacing } = useTheme();
  const save = useSetBuiltinAi();
  const test = useTestBuiltinAi();
  const [picked, setPicked] = useState<BuiltinAiMode | null>(null);
  const [draft, setDraft] = useState<CustomDraft>(() => draftFrom(view));
  const mode = picked ?? view.mode;
  const hint = hintLine(view);
  const result = test.data ? testLine(test.data) : null;

  const pick = (next: BuiltinAiMode) => {
    inBackground(Haptics.selectionAsync(), "Built-in AI: pick");
    setPicked(next);
    test.reset();
    if (next !== view.mode && canPick(next, draft)) save.mutate(updateFor(next, draft));
  };
  const edit = (change: Partial<CustomDraft>) => {
    setDraft((before) => ({ ...before, ...change }));
    test.reset();
  };

  return (
    <View style={{ gap: spacing.md }}>
      <Section
        title={builtinAiTitle}
        subtitle={builtinAiSubtitle}
        footer={view.setByServer ? "Your Home computer was started with its own setting for this." : undefined}
      >
        {builtinAiChoices.map((choice) => (
          <ListRow
            key={choice.mode}
            title={choice.label}
            subtitle={choice.line}
            onPress={() => pick(choice.mode)}
            opens={false}
            trailing={
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                {choice.tag ? <Chip label={choice.tag} /> : null}
                {mode === choice.mode ? <Icon name="checkmark" size={20} color={colors.accent} /> : <View style={{ width: 20 }} />}
              </View>
            }
          />
        ))}
      </Section>

      {mode === "custom" ? (
        <CustomForm
          draft={draft}
          keySaved={keyLine(view)}
          busy={save.isPending}
          onEdit={edit}
          onSave={() => save.mutate(updateFor("custom", draft))}
        />
      ) : null}

      {hint ? (
        <Text variant="footnote" tone="warning">
          {hint}
        </Text>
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

import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { Pressable, View } from "react-native";
import type { FocusConfigView } from "@/api";
import { inBackground } from "@/log";
import { useFocusConfig, useSetFocusConfig } from "@/state/queries";
import { useTheme } from "@/theme";
import { Chip, ErrorState, ListRow, Loading, Screen, Section, Text, Toggle, usePullRefresh } from "@/ui";
import { builtinAiLinkLabel, builtinAiPlace, focusExplainer, focusHealthLine, focusOn, focusStatusLine, toggleUpdate } from "./focus";

/** Settings › Connections › Focus: what it is, on or off, how it stands, and where how it reads messages is chosen. */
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
  const navigation = useNavigation();
  const save = useSetFocusConfig();
  // While a switch is on its way, show where it is going.
  const on = save.isPending && save.variables ? save.variables.enabled : focusOn(config);
  const line = focusStatusLine({ ...config.status, enabled: on });
  const health = on ? focusHealthLine(config.status) : null;

  const toggle = (next: boolean) => {
    inBackground(Haptics.selectionAsync(), "Focus: toggle");
    save.mutate(toggleUpdate(next));
  };

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.xs }}>
        <Text>{focusExplainer[0]}</Text>
        <Text tone="secondary">{focusExplainer[1]}</Text>
      </View>

      <Section footer={save.isError ? `Not saved: ${save.error.message}` : undefined}>
        <ListRow
          key="on"
          icon="layers-outline"
          title="Focus"
          subtitle={on ? "On in every room" : "Off"}
          trailing={<Toggle value={on} onChange={toggle} label="Focus" disabled={save.isPending} />}
        />
      </Section>

      <View style={{ gap: spacing.xs }}>
        <Chip label={line.text} tone={line.tone} accessibilityLabel={`Focus now: ${line.text}`} />
        {on && line.hint ? (
          <Text variant="footnote" tone="warning">
            {line.hint}
          </Text>
        ) : null}
        {health ? (
          <Text variant="footnote" tone="secondary">
            {health}
          </Text>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="link"
        onPress={() => navigation.navigate("SettingsGroup", builtinAiPlace)}
        hitSlop={8}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, alignSelf: "flex-start" })}
      >
        <Text variant="footnote" style={{ color: colors.accent }}>
          {builtinAiLinkLabel}
        </Text>
      </Pressable>
    </View>
  );
}

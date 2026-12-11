import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { RootScreenProps } from "@/navigation/types";
import { usePrefs, useRoomNotificationsStore } from "@/state/hooks";
import { useTheme } from "@/theme";
import { Icon, ListRow, Section, SectionHeading, Text, TextField, type IconName } from "@/ui";
import { groupName, groupStatus, pathOf, SETTINGS_SECTIONS, type Destination, type SettingsSectionId } from "./entries";
import { search, suggestions, type Row } from "./find";
import { useSettingsNow } from "./useSettingsNow";

interface SectionItem {
  key: string;
  icon: IconName;
  title: string;
  subtitle: string;
  to: Destination;
}

/**
 * Settings front door: a search over every setting, Desktop-aligned grouped sections (`General`, `Runtime`,
 * `Safety & Memory`, `System`), and `Suggested` quick actions.
 */
export function SettingsScreen({ navigation }: RootScreenProps<"Settings">) {
  const { colors, spacing } = useTheme();
  const now = useSettingsNow();
  const homeDeviceName = usePrefs((s) => s.homeDeviceName);
  const customRoomCount = useRoomNotificationsStore((s) => Object.keys(s.byRoom).length);
  const [query, setQuery] = useState("");
  const typed = query.trim() !== "";
  const found = typed ? search(query, now) : null;
  const rows = found ? found.rows : suggestions(now);
  const open = (to: Destination) => {
    if ("group" in to) navigation.navigate("SettingsGroup", to.focus ? { group: to.group, focus: to.focus } : { group: to.group });
    else if (to.screen === "Account") navigation.navigate("Account");
    else if (to.screen === "Notifications") navigation.navigate("Notifications");
    else navigation.navigate(to.screen);
  };
  const notificationsLine =
    customRoomCount === 0
      ? "Per-room alerts, sounds, previews, and custom icons"
      : `${customRoomCount} ${customRoomCount === 1 ? "room" : "rooms"} customized`;
  const devicesSubtitle = [homeDeviceName ? `Home: ${homeDeviceName}` : null, groupStatus("devices", now) || "Phones, Home, and pairing"]
    .filter(Boolean)
    .join(" · ");

  const sectionItems: Record<SettingsSectionId, SectionItem[]> = {
    General: [
      {
        key: "ember",
        icon: "flame-outline",
        title: groupName.ember,
        subtitle: groupStatus("ember", now) || "Name, busy mode, and look",
        to: { group: "ember" },
      },
      {
        key: "appearance",
        icon: "sunny-outline",
        title: groupName.appearance,
        subtitle: groupStatus("appearance", now),
        to: { group: "appearance" },
      },
    ],
    Runtime: [
      {
        key: "devices",
        icon: "hardware-chip-outline",
        title: groupName.devices,
        subtitle: devicesSubtitle,
        to: { group: "devices" },
      },
      {
        key: "connections",
        icon: "git-network-outline",
        title: groupName.connections,
        subtitle: groupStatus("connections", now) || "Data sources, Chrome, tools, and skills",
        to: { group: "connections" },
      },
      {
        key: "credentials",
        icon: "key-outline",
        title: "Model & Credentials",
        subtitle: now.provider ?? "Claude, OpenAI, DeepSeek, Ollama…",
        to: { screen: "Credentials" },
      },
      {
        key: "providers",
        icon: "layers-outline",
        title: "Providers & Pools",
        subtitle: now.pools ?? "Providers, failover pools, and usage across your devices",
        to: { screen: "Providers" },
      },
      {
        key: "failover-history",
        icon: "swap-horizontal-outline",
        title: "Failover history",
        subtitle: "Automatic switches, transcript relinks, and cooldown resets",
        to: { screen: "FailoverHistory" },
      },
      ...(now.hasAccount
        ? [
            {
              key: "account",
              icon: "person-circle-outline" as const,
              title: groupName.account,
              subtitle: "Your opensecond.ai account · optional",
              to: { screen: "Account" as const },
            },
          ]
        : []),
    ],
    "Safety & Memory": [
      {
        key: "agents",
        icon: "people-outline",
        title: "Agents & Approvals",
        subtitle: "Personas, approvers, and approval policies",
        to: { screen: "Agents" },
      },
      {
        key: "about-you",
        icon: "book-outline",
        title: "About You & Memory",
        subtitle:
          now.facts === undefined
            ? "Facts, and lessons from your corrections"
            : `${now.facts} ${now.facts === 1 ? "thing" : "things"} known`,
        to: { screen: "AboutYou" },
      },
      {
        key: "notifications",
        icon: "notifications-outline",
        title: "Notifications",
        subtitle: notificationsLine,
        to: { screen: "Notifications" },
      },
      {
        key: "privacy",
        icon: "shield-outline",
        title: groupName.privacy,
        subtitle: "Where your data goes",
        to: { group: "privacy" },
      },
      {
        key: "sharing",
        icon: "share-outline",
        title: groupName.sharing,
        subtitle: groupStatus("sharing", now),
        to: { group: "sharing" },
      },
    ],
    System: [
      {
        key: "advanced",
        icon: "options-outline",
        title: "Diagnostics & Updates",
        subtitle: groupStatus("advanced", now),
        to: { group: "advanced" },
      },
    ],
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View style={[styles.search, { gap: spacing.sm }]}>
          <TextField
            value={query}
            onChangeText={setQuery}
            placeholder="What do you want to change?"
            accessibilityLabel="Search settings"
            autoCorrect={false}
            autoCapitalize="none"
            clearButtonMode="while-editing"
            returnKeyType="search"
            onSubmitEditing={() => {
              const top = rows[0];
              if (top) open(top.entry.to);
            }}
          />
        </View>
        {typed ? (
          <>
            {found?.nothing ? <Text tone="secondary">Nothing called that. Browse the sections below.</Text> : null}
            {rows.length > 0 ? (
              <Section>
                {rows.map((row) => (
                  <ResultRow key={row.entry.id} row={row} onPress={() => open(row.entry.to)} />
                ))}
              </Section>
            ) : null}
          </>
        ) : (
          <>
            {SETTINGS_SECTIONS.map((sectionTitle) => (
              <Section key={sectionTitle} title={sectionTitle}>
                {sectionItems[sectionTitle].map((item) => (
                  <ListRow
                    key={item.key}
                    icon={item.icon}
                    iconWeight="duotone"
                    title={item.title}
                    subtitle={item.subtitle}
                    onPress={() => open(item.to)}
                  />
                ))}
              </Section>
            ))}
            {rows.length > 0 ? (
              <View style={{ gap: spacing.sm }}>
                <SectionHeading>Suggested</SectionHeading>
                <Section>
                  {rows.map((row) => (
                    <ResultRow key={row.entry.id} row={row} onPress={() => open(row.entry.to)} />
                  ))}
                </Section>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** A suggestion or a result: its icon, its title with the match marked, its line, and where it lives. */
function ResultRow({ row, onPress }: { row: Row; onPress: () => void }) {
  const { colors, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.title}, ${row.line}, in ${pathOf(row.entry)}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { gap: spacing.md, padding: spacing.md, backgroundColor: pressed ? colors.surfaceRaised : colors.surface },
      ]}
    >
      <Icon name={row.icon} color={colors.textSecondary} weight="duotone" />
      <View style={styles.text}>
        <Text numberOfLines={2}>{marked(row, colors.accent)}</Text>
        <Text variant="footnote" tone="secondary" numberOfLines={2}>
          {row.line}
        </Text>
      </View>
      <Text variant="caption" tone="tertiary">
        {pathOf(row.entry)}
      </Text>
      <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
    </Pressable>
  );
}

/** The title, its matched parts in the accent. */
function marked(row: Row, accent: string) {
  if (row.marks.length === 0) return row.title;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of row.marks) {
    if (start < at) continue;
    parts.push(row.title.slice(at, start));
    parts.push(
      <Text key={start} weight="600" style={{ color: accent }}>
        {row.title.slice(start, end)}
      </Text>,
    );
    at = end;
  }
  parts.push(row.title.slice(at));
  return parts;
}

const styles = StyleSheet.create({
  search: { flexDirection: "column" },
  row: { flexDirection: "row", alignItems: "center" },
  text: { flex: 1, gap: 2 },
});

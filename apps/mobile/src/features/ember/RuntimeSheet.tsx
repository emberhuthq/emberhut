import * as Haptics from "expo-haptics";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ProviderInstance, RoomAccountOption, RoomAccountPage, TargetBadge } from "@/api";
import { ProviderBadge } from "@/features/providers/ProviderBadge";
import { useProviderBadges, type ProviderBadges } from "@/features/providers/useProviderBadges";
import { inBackground } from "@/log";
import {
  useChangePicker,
  useChooseModel,
  useCheckUsage,
  useEmberModel,
  usePicker,
  useRoomAccount,
  useRoomTarget,
  useSetRoomAccount,
  useSetRoomTarget,
  useUseAccount,
} from "@/state/queries";
import { minTap, useTheme } from "@/theme";
import { Button, Chip, Icon, ProgressBar, SectionHeading, Text } from "@/ui";
import { EngineSetupSheet } from "./EngineSetupSheet";
import { setupTarget, type SetupTarget } from "./engineSetup";
import { changeFor, roomRows, type ModelRow } from "./model";
import { ModelPicker } from "./ModelPicker";
import { ModelRows } from "./ModelRows";
import { formatLimitedUntil, formatResetTime, meterFillColor, resolveProviderInfo } from "./runtime";
import { isTargetOffline } from "./target";

export interface RuntimeSheetProps {
  visible: boolean;
  room: number;
  roomName: string;
  targetBadge?: TargetBadge | null;
  onClose: () => void;
  onChangeTarget: () => void;
}

function barColor(level: "success" | "warning" | "danger", colors: ReturnType<typeof useTheme>["colors"]): string {
  if (level === "danger") return colors.danger;
  if (level === "warning") return colors.warning;
  return colors.done;
}

/**
 * Unified runtime control sheet for a room:
 * Model picker, Account & live 5h/7d usage meters (or clean provider status on Gemini ACP / non-usage providers),
 * and Execution target summary with handoff to `TargetSheet`.
 */
export function RuntimeSheet({ visible, room, roomName, targetBadge, onClose, onChangeTarget }: RuntimeSheetProps) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const [subview, setSubview] = useState<"main" | "globalDefault">("main");
  const [setup, setSetup] = useState<SetupTarget | null>(null);

  const picker = usePicker(room, visible);
  const changePicker = useChangePicker(room);
  // A server without the picker (it answers 404) gets the older flat model list.
  const flatList = picker.isError;
  const model = useEmberModel(visible && flatList);
  const chooseModel = useChooseModel();
  const targetPage = useRoomTarget(room, visible);
  const setTarget = useSetRoomTarget(room);
  const accountPage = useRoomAccount(room, visible);
  const setRoomAccount = useSetRoomAccount(room);
  const useAccount = useUseAccount();
  const checkUsage = useCheckUsage();
  const badges = useProviderBadges(visible);

  const shownSubview = visible ? subview : "main";

  const close = () => {
    chooseModel.reset();
    changePicker.reset();
    setRoomAccount.reset();
    setTarget.reset();
    useAccount.reset();
    checkUsage.reset();
    setSubview("main");
    setSetup(null);
    onClose();
  };

  const pickModel = (row: ModelRow) => {
    const change = model.data ? changeFor(row, room) : null;
    if (!change) return;
    inBackground(Haptics.selectionAsync(), "RuntimeSheet: pickModel");
    chooseModel.mutate(change, {
      onSuccess: () => {
        inBackground(accountPage.refetch(), "RuntimeSheet: refetchAccount");
      },
    });
  };

  const activeTarget = targetPage.data?.current ?? targetBadge ?? null;
  const targetDevice = activeTarget?.machine ?? null;
  const offline = isTargetOffline(activeTarget);
  const targetLabel = activeTarget?.label ?? "Home";
  const targetDetail = activeTarget?.folder ? activeTarget.folder : activeTarget?.machine ? "Pinned device" : "Direct Home execution";

  const errorMessage =
    changePicker.error?.message ??
    chooseModel.error?.message ??
    setRoomAccount.error?.message ??
    useAccount.error?.message ??
    checkUsage.error?.message ??
    setTarget.error?.message ??
    null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" accessibilityRole="button" />
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.surface,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            paddingTop: spacing.md,
            paddingBottom: insets.bottom + spacing.md,
          },
        ]}
      >
        <View style={[styles.header, { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, borderBottomColor: colors.border }]}>
          <View style={styles.headerText}>
            {shownSubview === "globalDefault" ? (
              <Pressable
                onPress={() => setSubview("main")}
                accessibilityRole="button"
                accessibilityLabel="Back to room runtime"
                style={({ pressed }) => [styles.backRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Icon name="chevron-back" size={18} color={colors.accent} />
                <Text variant="callout" weight="600" tone="accent">
                  Back
                </Text>
              </Pressable>
            ) : null}
            <Text variant="headline" numberOfLines={1}>
              {shownSubview === "globalDefault" ? "Global Claude default" : `Runtime in ${roomName}`}
            </Text>
            <Text variant="footnote" tone="secondary" numberOfLines={2}>
              {shownSubview === "globalDefault"
                ? "Applies to every workspace room set to Follow default."
                : "Target, model, and account for this room\u2019s next message."}
            </Text>
          </View>
          <Pressable
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Done"
            hitSlop={8}
            style={({ pressed }) => [
              styles.doneBtn,
              { backgroundColor: colors.surfaceRaised, borderRadius: radius.pill, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Text variant="footnote" weight="600" tone="secondary">
              Done
            </Text>
          </Pressable>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: spacing.sm }}>
          {shownSubview === "globalDefault" && accountPage.data ? (
            <GlobalDefaultSubview
              page={accountPage.data}
              badges={badges}
              busy={useAccount.isPending}
              onPick={(acct) => {
                inBackground(Haptics.selectionAsync(), "RuntimeSheet: pickGlobalAccount");
                useAccount.mutate(acct, {
                  onSuccess: () => {
                    inBackground(accountPage.refetch(), "RuntimeSheet: refetchAccount");
                  },
                });
              }}
            />
          ) : (
            <View style={{ gap: spacing.lg, paddingTop: spacing.md }}>
              <View style={{ gap: spacing.xs }}>
                <View style={{ paddingHorizontal: spacing.lg }}>
                  <SectionHeading>Model</SectionHeading>
                </View>
                {picker.data ? (
                  <ModelPicker
                    page={picker.data}
                    busy={changePicker.isPending}
                    onSelect={(selection) =>
                      changePicker.mutate(
                        { selection },
                        { onSuccess: () => inBackground(accountPage.refetch(), "RuntimeSheet: refetchAccount") },
                      )
                    }
                    onFavorites={(favorites) => changePicker.mutate({ favorites })}
                  />
                ) : !flatList ? (
                  <ActivityIndicator color={colors.accent} style={{ padding: spacing.md }} />
                ) : model.data ? (
                  <ModelRows
                    rows={roomRows(model.data, room, targetPage.data?.unavailable)}
                    onChoose={pickModel}
                    onSetup={(row) => setSetup(setupTarget(row.setup))}
                    busy={chooseModel.isPending}
                    badgeFor={(row) => (row.choice ? badges.forModel(row.choice.model, row.choice.provider, targetDevice) : undefined)}
                  />
                ) : model.isError ? (
                  <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.lg }}>
                    {model.error.message}
                  </Text>
                ) : (
                  <ActivityIndicator color={colors.accent} style={{ padding: spacing.md }} />
                )}
              </View>

              <View style={[styles.divider, { backgroundColor: colors.border, marginHorizontal: spacing.lg }]} />

              <AccountSection
                page={accountPage.data}
                badgeFor={(id) => badges.forAccount(id, targetDevice)}
                isLoading={accountPage.isLoading}
                errorMessage={accountPage.isError ? accountPage.error.message : null}
                switchingRoom={setRoomAccount.isPending}
                checkingUsage={checkUsage.isPending}
                onSelectRoomAccount={(acct) => {
                  inBackground(Haptics.selectionAsync(), "RuntimeSheet: setRoomAccount");
                  setRoomAccount.mutate({ account: acct });
                }}
                onCheckUsage={() => {
                  inBackground(Haptics.selectionAsync(), "RuntimeSheet: checkUsage");
                  checkUsage.mutate(undefined, {
                    onSuccess: () => {
                      inBackground(accountPage.refetch(), "RuntimeSheet: refetchAccount");
                    },
                  });
                }}
                onOpenGlobalDefault={() => setSubview("globalDefault")}
              />

              <View style={[styles.divider, { backgroundColor: colors.border, marginHorizontal: spacing.lg }]} />

              <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
                <SectionHeading style={{ paddingHorizontal: 0 }}>Execution target</SectionHeading>
                <View
                  style={[
                    styles.card,
                    {
                      backgroundColor: colors.surfaceRaised,
                      borderColor: offline ? colors.warning : colors.border,
                      borderRadius: radius.md,
                      padding: spacing.md,
                      gap: spacing.sm,
                    },
                  ]}
                >
                  <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                    <View style={[styles.rowCenter, { gap: spacing.sm, flex: 1 }]}>
                      <View
                        style={[
                          styles.statusDot,
                          {
                            backgroundColor: offline ? colors.warning : activeTarget?.online === false ? colors.textTertiary : colors.done,
                          },
                        ]}
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text variant="callout" weight="600" numberOfLines={1}>
                          {targetLabel}
                        </Text>
                        <Text variant="footnote" tone={offline ? "warning" : "secondary"} numberOfLines={1}>
                          {offline ? "Runner offline \u2014 queued until back online" : targetDetail}
                        </Text>
                      </View>
                    </View>
                    <Pressable
                      onPress={() => {
                        close();
                        onChangeTarget();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Change execution target"
                      style={({ pressed }) => [
                        styles.inlineAction,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                          borderRadius: radius.sm,
                          opacity: pressed ? 0.65 : 1,
                        },
                      ]}
                    >
                      <Text variant="footnote" weight="600" tone="accent">
                        Change
                      </Text>
                      <Icon name="chevron-forward" size={14} color={colors.accent} />
                    </Pressable>
                  </View>
                  {offline ? (
                    <Button
                      label="Answer from the server this time"
                      variant="secondary"
                      loading={setTarget.isPending}
                      onPress={() => setTarget.mutate({ serverOnce: true })}
                    />
                  ) : null}
                </View>
              </View>
            </View>
          )}

          {errorMessage ? (
            <Text variant="footnote" tone="danger" style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
              {errorMessage}
            </Text>
          ) : null}
        </ScrollView>
      </View>
      <EngineSetupSheet target={visible ? setup : null} room={room} roomTarget={targetPage.data?.target} onClose={() => setSetup(null)} />
    </Modal>
  );
}

function AccountSection({
  page,
  badgeFor,
  isLoading,
  errorMessage,
  switchingRoom,
  checkingUsage,
  onSelectRoomAccount,
  onCheckUsage,
  onOpenGlobalDefault,
}: {
  page: RoomAccountPage | undefined;
  badgeFor: (account: string) => ProviderInstance | undefined;
  isLoading: boolean;
  errorMessage: string | null;
  switchingRoom: boolean;
  checkingUsage: boolean;
  onSelectRoomAccount: (account: string | null) => void;
  onCheckUsage: () => void;
  onOpenGlobalDefault: () => void;
}) {
  const { colors, radius, spacing } = useTheme();

  if (isLoading && !page) {
    return (
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.xs }}>
        <SectionHeading style={{ paddingHorizontal: 0 }}>Account &amp; usage</SectionHeading>
        <ActivityIndicator color={colors.accent} style={{ padding: spacing.md }} />
      </View>
    );
  }
  if (errorMessage && !page) {
    return (
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.xs }}>
        <SectionHeading style={{ paddingHorizontal: 0 }}>Account &amp; usage</SectionHeading>
        <Text variant="footnote" tone="danger">
          {errorMessage}
        </Text>
      </View>
    );
  }
  if (!page) return null;

  const isClaudeUsage = page.provider === "claude" && (page.providerInfo?.supportsUsage ?? true);
  if (!isClaudeUsage) {
    const info = resolveProviderInfo(page);
    const tone = info.status === "limited" || info.status === "expired" ? "warning" : info.status === "connected" ? "done" : "muted";
    return (
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
        <SectionHeading style={{ paddingHorizontal: 0 }}>Provider &amp; account</SectionHeading>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.border,
              borderRadius: radius.md,
              padding: spacing.md,
              gap: spacing.xs,
            },
          ]}
        >
          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <Text variant="callout" weight="600" style={{ flex: 1 }} numberOfLines={1}>
              {info.plan ?? info.label}
            </Text>
            <Chip label={info.status.charAt(0).toUpperCase() + info.status.slice(1)} tone={tone} />
          </View>
          {info.authMode ? (
            <Text variant="footnote" tone="secondary">
              {info.authMode}
            </Text>
          ) : null}
          {info.note ? (
            <Text variant="footnote" tone="secondary">
              {info.note}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  const followDefault = !page.own;
  const activeAccountId = page.current.accountId ?? null;

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={[styles.rowBetween, { paddingHorizontal: spacing.lg, gap: spacing.sm }]}>
        <SectionHeading style={{ paddingHorizontal: 0 }}>Account &amp; usage</SectionHeading>
        <View style={[styles.rowCenter, { gap: spacing.sm }]}>
          <Pressable
            onPress={onCheckUsage}
            disabled={checkingUsage}
            accessibilityRole="button"
            accessibilityLabel="Refresh account usage"
            style={({ pressed }) => [styles.actionTextBtn, { opacity: pressed || checkingUsage ? 0.6 : 1 }]}
          >
            {checkingUsage ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Icon name="refresh" size={14} color={colors.accent} />
            )}
            <Text variant="footnote" weight="600" tone="accent">
              Refresh
            </Text>
          </Pressable>
          <Pressable
            onPress={onOpenGlobalDefault}
            accessibilityRole="button"
            accessibilityLabel="Global default account settings"
            style={({ pressed }) => [styles.actionTextBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text variant="footnote" weight="600" tone="accent">
              Global default
            </Text>
            <Icon name="chevron-forward" size={14} color={colors.accent} />
          </Pressable>
        </View>
      </View>

      <Pressable
        onPress={() => {
          if (!followDefault) onSelectRoomAccount(null);
        }}
        disabled={switchingRoom}
        accessibilityRole="radio"
        accessibilityState={{ checked: followDefault }}
        style={({ pressed }) => [
          styles.row,
          {
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.sm,
            backgroundColor: pressed ? colors.surfaceRaised : "transparent",
          },
        ]}
      >
        <View style={styles.rowText}>
          <Text tone={followDefault ? "accent" : "primary"} weight={followDefault ? "600" : undefined} numberOfLines={1}>
            {`Use default (${page.defaultLabel})`}
          </Text>
          <Text variant="footnote" tone="secondary">
            {page.defaultMode === "auto" ? "Picks whichever Claude account has the most room" : "Follows the workspace default account"}
          </Text>
        </View>
        {followDefault ? <Icon name="checkmark" size={20} color={colors.accent} /> : null}
      </Pressable>

      <View style={{ gap: spacing.xs, paddingHorizontal: spacing.lg }}>
        {page.accounts.map((acct) => (
          <ClaudeAccountCard
            key={acct.id}
            account={acct}
            badge={badgeFor(acct.id)}
            pinnedHere={page.own === acct.id}
            inUseViaDefault={!page.own && activeAccountId === acct.id}
            busy={switchingRoom}
            onPress={() => {
              if (page.own !== acct.id) onSelectRoomAccount(acct.id);
            }}
          />
        ))}
      </View>
    </View>
  );
}

function ClaudeAccountCard({
  account,
  badge,
  pinnedHere,
  inUseViaDefault,
  busy,
  onPress,
}: {
  account: RoomAccountOption;
  badge: ProviderInstance | undefined;
  pinnedHere: boolean;
  inUseViaDefault: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const limitedLabel = formatLimitedUntil(account.limitedUntil);
  const r5 = formatResetTime(account.resets5h);
  const r7 = formatResetTime(account.resets7d);
  const p5 = account.used5h ?? 0;
  const p7 = account.used7d ?? 0;

  return (
    <Pressable
      onPress={onPress}
      disabled={!account.availableOnTarget || busy}
      accessibilityRole="radio"
      accessibilityState={{ checked: pinnedHere, disabled: !account.availableOnTarget }}
      style={({ pressed }) => [
        styles.accountCard,
        {
          backgroundColor: pinnedHere ? `${colors.accent}14` : colors.surfaceRaised,
          borderColor: pinnedHere ? colors.accent : inUseViaDefault ? `${colors.accent}55` : colors.border,
          borderRadius: radius.md,
          padding: spacing.md,
          gap: spacing.xs + 2,
          opacity: !account.availableOnTarget ? 0.55 : pressed ? 0.78 : 1,
        },
      ]}
    >
      <View style={[styles.rowBetween, { gap: spacing.xs }]}>
        <View style={[styles.rowCenter, { gap: spacing.xs, flex: 1, flexWrap: "wrap" }]}>
          {badge ? <ProviderBadge instance={badge} size={22} /> : null}
          <Text variant="callout" weight="600" tone={pinnedHere ? "accent" : "primary"} numberOfLines={1}>
            {account.name}
          </Text>
          {inUseViaDefault ? <Chip label="In use" tone="needsYou" /> : null}
          {account.best && !limitedLabel ? <Chip label="most room" tone="done" /> : null}
          {limitedLabel ? <Chip label={limitedLabel} tone="danger" /> : null}
        </View>
        {pinnedHere ? <Icon name="checkmark" size={18} color={colors.accent} /> : null}
      </View>

      {!account.loggedIn ? (
        <Text variant="footnote" tone="warning">
          Not signed in
        </Text>
      ) : !account.availableOnTarget && account.unavailableWhy ? (
        <Text variant="footnote" tone="warning">
          {account.unavailableWhy}
        </Text>
      ) : (
        <View style={{ gap: spacing.xs }}>
          <UsageMeterRow label="5h" used={p5} resetText={r5} color={barColor(meterFillColor(p5), colors)} />
          <UsageMeterRow label="7d" used={p7} resetText={r7} color={barColor(meterFillColor(p7), colors)} />
        </View>
      )}
    </Pressable>
  );
}

function UsageMeterRow({ label, used, resetText, color }: { label: string; used: number; resetText: string; color: string }) {
  const { spacing } = useTheme();
  const clamped = Math.min(Math.max(used, 0), 100);
  return (
    <View style={{ gap: 3 }}>
      <View style={[styles.rowBetween, { gap: spacing.xs }]}>
        <Text variant="caption" tone="secondary" weight="600">
          {`${label} \u00b7 ${Math.round(clamped)}%`}
        </Text>
        {resetText ? (
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {resetText}
          </Text>
        ) : null}
      </View>
      <ProgressBar value={clamped / 100} color={color} label={`${label} quota ${Math.round(clamped)}%`} />
    </View>
  );
}

function GlobalDefaultSubview({
  page,
  badges,
  busy,
  onPick,
}: {
  page: RoomAccountPage;
  badges: ProviderBadges;
  busy: boolean;
  onPick: (account: string) => void;
}) {
  const { colors, spacing } = useTheme();
  const isAuto = page.defaultMode === "auto";
  return (
    <View style={{ paddingTop: spacing.sm }}>
      <Pressable
        onPress={() => {
          if (!isAuto) onPick("auto");
        }}
        disabled={busy}
        accessibilityRole="radio"
        accessibilityState={{ checked: isAuto }}
        style={({ pressed }) => [
          styles.row,
          {
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.sm,
            backgroundColor: pressed ? colors.surfaceRaised : "transparent",
          },
        ]}
      >
        <View style={styles.rowText}>
          <Text tone={isAuto ? "accent" : "primary"} weight={isAuto ? "600" : undefined}>
            Auto (most room)
          </Text>
          <Text variant="footnote" tone="secondary">
            Automatically prefers whichever Claude account has the most headroom
          </Text>
        </View>
        {isAuto ? <Icon name="checkmark" size={20} color={colors.accent} /> : null}
      </Pressable>

      {page.accounts.map((acct) => {
        const pinned = page.defaultMode === "pinned" && page.defaultPin === acct.id;
        const badge = badges.forAccount(acct.id);
        return (
          <View key={acct.id}>
            <View style={[styles.rowDivider, { backgroundColor: colors.border, marginLeft: spacing.lg }]} />
            <Pressable
              onPress={() => {
                if (!pinned) onPick(acct.id);
              }}
              disabled={busy}
              accessibilityRole="radio"
              accessibilityState={{ checked: pinned }}
              style={({ pressed }) => [
                styles.row,
                {
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.sm,
                  backgroundColor: pressed ? colors.surfaceRaised : "transparent",
                },
              ]}
            >
              {badge ? <ProviderBadge instance={badge} size={24} /> : null}
              <View style={styles.rowText}>
                <Text tone={pinned ? "accent" : "primary"} weight={pinned ? "600" : undefined}>
                  {acct.name}
                </Text>
                <Text variant="footnote" tone="secondary">
                  {`5h ${Math.round(acct.used5h ?? 0)}% \u00b7 7d ${Math.round(acct.used7d ?? 0)}%`}
                </Text>
              </View>
              {pinned ? <Icon name="checkmark" size={20} color={colors.accent} /> : null}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { maxHeight: "86%" },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: { flex: 1, gap: 2 },
  backRow: { flexDirection: "row", alignItems: "center", gap: 2, marginBottom: 4 },
  doneBtn: { paddingHorizontal: 12, paddingVertical: 6 },
  divider: { height: StyleSheet.hairlineWidth },
  rowDivider: { height: StyleSheet.hairlineWidth },
  card: { borderWidth: StyleSheet.hairlineWidth },
  accountCard: { borderWidth: StyleSheet.hairlineWidth },
  row: { minHeight: minTap + 4, flexDirection: "row", alignItems: "center", gap: 12 },
  rowText: { flex: 1, gap: 2 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowCenter: { flexDirection: "row", alignItems: "center" },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  inlineAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionTextBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
});

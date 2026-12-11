import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import type { OpenSecondState, LinkKind, NodeCard, NodeLink } from "@/api";
import { inBackground } from "@/log";
import { api } from "@/services";
import { queryKeys } from "@/state/query";
import { minTap, useTheme } from "@/theme";
import { Button, Icon, Sheet, Text } from "@/ui";
import { CARD_MAX_CHARS, cardCharCount, linkKindLabel, linkTargets, validateCardSummary } from "./nodeDetails";

export interface NodeDetailsSheetProps {
  visible: boolean;
  room: number;
  roomName: string;
  data: OpenSecondState | undefined;
  onClose: () => void;
  onOpenRoom: (room: number) => void;
}

const KINDS: readonly { kind: LinkKind; label: string }[] = [
  { kind: "depends_on", label: "Depends on" },
  { kind: "informs", label: "Informs" },
  { kind: "relates_to", label: "Relates to" },
];

/** Bottom sheet for viewing and editing a room or task thread's distilled node card and sideways links. */
export function NodeDetailsSheet({ visible, room, roomName, data, onClose, onOpenRoom }: NodeDetailsSheetProps) {
  const card = data?.nodeCard?.room === room ? data.nodeCard : null;
  const links = data?.room === room ? (data.nodeLinks ?? []) : [];
  const title = roomName ? `${roomName} · Node details` : "Node details";
  return (
    <Sheet visible={visible} title={title} onClose={onClose} right={{ label: "Done", onPress: onClose, strong: true }}>
      {visible ? (
        <NodeDetailsBody
          key={`${room}-${card?.updatedAt ?? "none"}`}
          room={room}
          data={data}
          card={card}
          links={links}
          onClose={onClose}
          onOpenRoom={onOpenRoom}
        />
      ) : (
        <View />
      )}
    </Sheet>
  );
}

function NodeDetailsBody({
  room,
  data,
  card,
  links,
  onClose,
  onOpenRoom,
}: {
  room: number;
  data: OpenSecondState | undefined;
  card: NodeCard | null;
  links: readonly NodeLink[];
  onClose: () => void;
  onOpenRoom: (room: number) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const client = useQueryClient();
  const targets = linkTargets(data, room);
  const [summary, setSummary] = useState(card?.summary ?? "");
  const [selectedTarget, setSelectedTarget] = useState<number | null>(() => targets[0]?.id ?? null);
  const [selectedKind, setSelectedKind] = useState<LinkKind>("depends_on");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const invalidate = () => inBackground(client.invalidateQueries({ queryKey: queryKeys.allStates }), "NodeDetailsSheet: invalidateQueries");

  const saveCard = useMutation({
    mutationFn: (text: string) => api.chat.setRoomCard(room, { summary: text }),
    onSuccess: () => {
      setProblem(null);
      invalidate();
    },
    onError: (err) => setProblem(err instanceof Error ? err.message : "Couldn't save node card."),
  });

  const addLink = useMutation({
    mutationFn: ({ to, kind, trimmedNote }: { to: number; kind: LinkKind; trimmedNote?: string }) =>
      api.chat.setRoomLink(room, { to, kind, note: trimmedNote }),
    onSuccess: () => {
      setNote("");
      setProblem(null);
      invalidate();
    },
    onError: (err) => setProblem(err instanceof Error ? err.message : "Couldn't save link."),
  });

  const dropLink = useMutation({
    mutationFn: (linkId: number) => api.chat.dropRoomLink(room, linkId),
    onSuccess: () => {
      setProblem(null);
      invalidate();
    },
    onError: (err) => setProblem(err instanceof Error ? err.message : "Couldn't remove link."),
  });

  const charCount = cardCharCount(summary);
  const overLimit = charCount > CARD_MAX_CHARS;
  const busy = saveCard.isPending || addLink.isPending || dropLink.isPending;
  const activeTarget = selectedTarget ?? targets[0]?.id ?? null;

  const onSaveCard = () => {
    const invalid = validateCardSummary(summary);
    if (invalid) {
      setProblem(invalid);
      return;
    }
    setProblem(null);
    saveCard.mutate(summary.trim());
  };

  const onAddLink = () => {
    if (activeTarget === null) return;
    const trimmed = note.trim();
    setProblem(null);
    addLink.mutate({ to: activeTarget, kind: selectedKind, trimmedNote: trimmed.length > 0 ? trimmed : undefined });
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.scroll, { padding: spacing.lg, gap: spacing.lg }]}>
      {problem !== null && (
        <View style={[styles.banner, { backgroundColor: colors.surfaceRaised, borderColor: colors.danger, borderRadius: radius.sm }]}>
          <Text variant="footnote" tone="danger">
            {problem}
          </Text>
        </View>
      )}

      <View style={{ gap: spacing.sm }}>
        <View style={styles.rowBetween}>
          <Text variant="callout" weight="600">
            Node card
          </Text>
          <Text variant="caption" tone={overLimit ? "danger" : "secondary"}>
            {`${charCount} / ${CARD_MAX_CHARS}`}
          </Text>
        </View>
        <TextInput
          value={summary}
          onChangeText={(next) => {
            setSummary(next);
            if (problem !== null) setProblem(null);
          }}
          placeholder="Distill goal, current state, key decisions, and promised interfaces…"
          placeholderTextColor={colors.textTertiary}
          multiline
          style={[
            styles.input,
            styles.multiline,
            {
              color: colors.text,
              borderColor: overLimit ? colors.danger : colors.border,
              borderRadius: radius.sm,
              backgroundColor: colors.surfaceRaised,
            },
          ]}
        />
        <View style={styles.rowBetween}>
          <Text variant="caption" tone="secondary" style={styles.hint}>
            Shared across ancestors and sideways links.
          </Text>
          <Button
            label="Save card"
            onPress={onSaveCard}
            loading={saveCard.isPending}
            disabled={busy || overLimit || summary.trim() === ""}
          />
        </View>
      </View>

      <View style={[styles.section, { borderTopColor: colors.border, gap: spacing.sm }]}>
        <Text variant="callout" weight="600">
          Sideways links
        </Text>
        {links.length === 0 ? (
          <Text variant="footnote" tone="secondary">
            No sideways links yet.
          </Text>
        ) : (
          links.map((link) => {
            const cleanNote = link.note?.trim();
            return (
              <View
                key={link.id}
                style={[styles.linkRow, { borderColor: colors.border, backgroundColor: colors.surfaceRaised, borderRadius: radius.sm }]}
              >
                <View style={[styles.kindPill, { backgroundColor: colors.background, borderRadius: radius.pill }]}>
                  <Text variant="caption" weight="600" tone="accent">
                    {linkKindLabel(link.kind, link.direction)}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    onClose();
                    onOpenRoom(link.peer);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Open linked node ${link.peerName}`}
                  style={styles.peerButton}
                >
                  <Text variant="callout" weight="600" numberOfLines={1}>
                    {link.peerName}
                  </Text>
                  {cleanNote ? (
                    <Text variant="caption" tone="secondary" numberOfLines={1}>
                      {cleanNote}
                    </Text>
                  ) : null}
                </Pressable>
                <Pressable
                  onPress={() => dropLink.mutate(link.id)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove link to ${link.peerName}`}
                  hitSlop={8}
                  style={styles.removeButton}
                >
                  <Icon name="close-circle-outline" size={20} color={colors.textSecondary} />
                </Pressable>
              </View>
            );
          })
        )}
      </View>

      {targets.length > 0 && (
        <View style={[styles.section, { borderTopColor: colors.border, gap: spacing.sm }]}>
          <Text variant="callout" weight="600">
            Add link
          </Text>
          <View style={styles.chipWrap}>
            {targets.slice(0, 10).map((target) => {
              const selected = activeTarget === target.id;
              return (
                <Pressable
                  key={target.id}
                  onPress={() => setSelectedTarget(target.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.choiceChip,
                    {
                      borderRadius: radius.pill,
                      borderColor: selected ? colors.accent : colors.border,
                      backgroundColor: selected ? colors.surfaceRaised : colors.background,
                    },
                  ]}
                >
                  <Text variant="footnote" weight="600" tone={selected ? "accent" : "primary"}>
                    {target.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.chipWrap}>
            {KINDS.map(({ kind, label }) => {
              const selected = selectedKind === kind;
              return (
                <Pressable
                  key={kind}
                  onPress={() => setSelectedKind(kind)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.choiceChip,
                    {
                      borderRadius: radius.pill,
                      borderColor: selected ? colors.accent : colors.border,
                      backgroundColor: selected ? colors.surfaceRaised : colors.background,
                    },
                  ]}
                >
                  <Text variant="footnote" weight="600" tone={selected ? "accent" : "secondary"}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Optional link note"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.input,
              {
                color: colors.text,
                borderColor: colors.border,
                borderRadius: radius.sm,
                backgroundColor: colors.surfaceRaised,
              },
            ]}
          />
          <View style={styles.alignEnd}>
            <Button label="Link node" onPress={onAddLink} loading={addLink.isPending} disabled={busy || activeTarget === null} />
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 24 },
  banner: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  hint: { flex: 1 },
  input: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  multiline: { minHeight: 96, textAlignVertical: "top" },
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14 },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  kindPill: { paddingHorizontal: 8, paddingVertical: 3 },
  peerButton: { flex: 1, minHeight: minTap - 8, justifyContent: "center" },
  removeButton: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  choiceChip: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 6 },
  alignEnd: { alignItems: "flex-end" },
});

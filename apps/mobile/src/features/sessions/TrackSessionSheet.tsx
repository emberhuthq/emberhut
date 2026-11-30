import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RoomRow } from "@/api";
import { mainRoom } from "@/config";
import { isArchived, isTaskThread } from "@/features/chat/rooms";
import { inBackground } from "@/log";
import { api } from "@/services";
import { queryKeys } from "@/state/query";
import { useTheme } from "@/theme";
import { Button, Icon, Text } from "@/ui";

export interface TrackSessionTarget {
  id: string;
  title: string;
}

export interface TrackSessionSheetProps {
  target: TrackSessionTarget | null;
  rooms: readonly RoomRow[];
  emberName: string;
  onClose: () => void;
  onTracked: (room: number) => void;
}

/** Modal room-picker promoting an untracked direct session into an anchored task thread. */
export function TrackSessionSheet({ target, rooms, emberName, onClose, onTracked }: TrackSessionSheetProps) {
  if (target === null) return null;
  return <TrackSessionModal key={target.id} target={target} rooms={rooms} emberName={emberName} onClose={onClose} onTracked={onTracked} />;
}

function TrackSessionModal({
  target,
  rooms,
  emberName,
  onClose,
  onTracked,
}: {
  target: TrackSessionTarget;
  rooms: readonly RoomRow[];
  emberName: string;
  onClose: () => void;
  onTracked: (room: number) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const [title, setTitle] = useState(target.title);

  const track = useMutation({
    mutationFn: async (room: number) => {
      const trimmed = title.trim();
      return api.sessions.trackSession(target.id, { room, title: trimmed.length > 0 ? trimmed : undefined });
    },
    onSuccess: (reply) => {
      inBackground(client.invalidateQueries({ queryKey: queryKeys.allStates }), "TrackSessionSheet: invalidateQueries");
      onClose();
      onTracked(reply.room);
    },
  });

  const close = () => {
    track.reset();
    onClose();
  };

  const candidates = rooms.filter((r) => !isTaskThread(r) && !isArchived(r) && r.active);
  const options =
    candidates.length > 0 ? candidates : [{ id: mainRoom, name: emberName, project: null, unread: 0, needs: 0, busy: false, active: true }];

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" accessibilityRole="button" />
      <View
        style={{
          backgroundColor: colors.surface,
          borderTopLeftRadius: radius.lg,
          borderTopRightRadius: radius.lg,
          padding: spacing.lg,
          paddingBottom: insets.bottom + spacing.md,
          gap: spacing.md,
          maxHeight: "75%",
        }}
      >
        <View style={styles.header}>
          <Text variant="headline">Track as task</Text>
          <Button label="Cancel" variant="plain" onPress={close} />
        </View>
        <View style={{ gap: spacing.xs }}>
          <Text variant="caption" tone="secondary">
            Task title
          </Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Task title"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.input,
              { color: colors.text, borderColor: colors.border, backgroundColor: colors.background, borderRadius: radius.md },
            ]}
          />
        </View>
        {track.isError && (
          <Text variant="footnote" tone="danger">
            {track.error instanceof Error ? track.error.message : "Couldn't track session"}
          </Text>
        )}
        <Text variant="caption" tone="secondary">
          Anchor thread in room
        </Text>
        <ScrollView style={{ maxHeight: 240 }}>
          <View style={{ gap: spacing.xs }}>
            {options.map((r) => {
              const label = r.id === mainRoom && (r.project == null || r.name === "") ? emberName : r.name;
              return (
                <Pressable
                  key={r.id}
                  disabled={track.isPending}
                  onPress={() => track.mutate(r.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Anchor in ${label}`}
                  style={({ pressed }) => [
                    styles.roomRow,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.background,
                      borderRadius: radius.md,
                      paddingHorizontal: spacing.md,
                      paddingVertical: spacing.sm + 2,
                      opacity: pressed || track.isPending ? 0.65 : 1,
                    },
                  ]}
                >
                  <Text variant="callout" numberOfLines={1} style={styles.fill}>
                    {label}
                  </Text>
                  <Icon name="chevron-forward" size={14} color={colors.textTertiary} />
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  input: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  roomRow: { flexDirection: "row", alignItems: "center", borderWidth: StyleSheet.hairlineWidth },
  fill: { flex: 1 },
});

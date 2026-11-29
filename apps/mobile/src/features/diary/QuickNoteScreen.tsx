import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, AppState, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import type { RootScreenProps } from "@/navigation/types";
import { diaryStore } from "@/services";
import { useDiary } from "@/state/hooks";
import { useNotes } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, EmptyState, KeyboardAvoider, SectionHeading, Text } from "@/ui";
import { isRightToLeft } from "@/ui/markdownParse";
import { MAX_NOTE_LEN, noteLength, noteOf, ownNotesOf } from "./book";
import { canSave, editorTitle, saveLabel } from "./editor";
import { dayOf, noteTime, roomLeft, tooLong } from "./words";

/**
 * A quick note (the keyboard in its field, "What's on your mind?", and today's notes under it) or one of your notes
 * being changed. Save keeps it and closes; Cancel, or a swipe down, closes, and a quick note closed unsaved keeps what
 * was written for the next one. A text longer than the server takes can't be saved: Save is off and the editor says by
 * how much. An edit emptied deletes the note, after asking.
 */
export function QuickNoteScreen({ route, navigation }: RootScreenProps<"QuickNote">) {
  const uid = route.params?.uid ?? null;
  const { colors, spacing, type } = useTheme();
  // Opening it reads the diary again, so today's notes are fresh.
  useNotes();
  const book = useDiary((s) => s.book);
  const editing = uid === null ? null : (noteOf(book, uid) ?? null);
  const [text, setText] = useState(() => (uid === null ? diaryStore.getState().book.draft : (editing?.text ?? "")));
  // What the draft keeps when the screen goes: read as it unmounts, after the last render.
  const kept = useRef({ text, saved: false });
  const write = (next: string) => {
    kept.current.text = next;
    setText(next);
  };
  const over = noteLength(text) - MAX_NOTE_LEN;
  const ready = canSave(text, uid !== null);
  const label = saveLabel(text, uid !== null);

  // A quick note closed without saving, however it closed (Cancel, a swipe down, the app sent away), keeps its words.
  useEffect(() => {
    if (uid !== null) return undefined;
    const keep = () => !kept.current.saved && diaryStore.getState().keepDraft(kept.current.text);
    const away = AppState.addEventListener("change", (state) => state !== "active" && keep());
    return () => {
      away.remove();
      keep();
    };
  }, [uid]);

  const save = () => {
    if (kept.current.saved || !ready) return;
    const done = () => {
      kept.current.saved = true;
      diaryStore.getState().save(text, uid);
      if (uid === null) diaryStore.getState().keepDraft("");
      navigation.goBack();
    };
    if (label === "Delete")
      Alert.alert("Delete this note?", "It goes from your diary on every device.", [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: done },
      ]);
    else done();
  };

  // The header's Save runs the latest save, with the words as they are now.
  const saving = useRef(save);
  useEffect(() => {
    saving.current = save;
  });
  const title = editorTitle(editing?.day ?? null);
  useLayoutEffect(() => {
    navigation.setOptions({
      title,
      headerLeft: () => (
        <Pressable onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={12}>
          <Text style={{ color: colors.accent }}>Cancel</Text>
        </Pressable>
      ),
      headerRight: () => (
        <Pressable
          onPress={() => saving.current()}
          disabled={!ready}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !ready }}
          hitSlop={12}
        >
          <Text weight="600" style={{ color: !ready ? colors.textTertiary : label === "Delete" ? colors.danger : colors.accent }}>
            {label}
          </Text>
        </Pressable>
      ),
    });
  }, [navigation, title, ready, label, colors.accent, colors.danger, colors.textTertiary]);

  if (uid !== null && editing === null)
    return <EmptyState icon="create-outline" title="This note is gone" message="It was deleted, here or on another device." />;

  const today = uid === null ? ownNotesOf(book, dayOf(new Date())) : [];
  const room = over > 0 ? null : roomLeft(noteLength(text), MAX_NOTE_LEN);
  return (
    <KeyboardAvoider>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
      >
        <TextInput
          value={text}
          onChangeText={write}
          placeholder={uid === null ? "What's on your mind?" : "Note"}
          placeholderTextColor={colors.textTertiary}
          selectionColor={colors.accent}
          accessibilityLabel={uid === null ? "Quick note" : "Note"}
          multiline
          autoFocus
          scrollEnabled={false}
          textAlignVertical="top"
          style={[type.body, styles.field, { color: colors.text }, isRightToLeft(text) && styles.rtl]}
        />
        {over > 0 ? (
          <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite">
            {tooLong(over, MAX_NOTE_LEN)}
          </Text>
        ) : room ? (
          <Text variant="footnote" tone="secondary" accessibilityLiveRegion="polite">
            {room}
          </Text>
        ) : null}
        {editing ? (
          <Button
            label="Delete note"
            variant="destructive"
            icon="trash-outline"
            onPress={() =>
              Alert.alert("Delete this note?", "It goes from your diary on every device.", [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => {
                    kept.current.saved = true;
                    diaryStore.getState().remove(editing.uid);
                    navigation.goBack();
                  },
                },
              ])
            }
          />
        ) : null}
        {today.length > 0 ? (
          <View style={{ gap: spacing.sm, paddingTop: spacing.md }}>
            <SectionHeading>Today</SectionHeading>
            {today.map((note) => (
              <View key={note.uid} style={[styles.row, { gap: spacing.md, paddingHorizontal: spacing.xs }]}>
                <Text variant="footnote" tone="tertiary" style={styles.time}>
                  {noteTime(note)}
                </Text>
                <Text variant="callout" tone="secondary" numberOfLines={2} style={[styles.fill, isRightToLeft(note.text) && styles.rtl]}>
                  {note.text}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoider>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 140, padding: 0 },
  row: { flexDirection: "row", alignItems: "flex-start" },
  fill: { flex: 1 },
  time: { width: 64, fontVariant: ["tabular-nums"] },
  rtl: { writingDirection: "rtl", textAlign: "right" },
});

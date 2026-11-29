// What the note editor (QuickNoteScreen) decides, apart from the screen so it is tested on its own.

import type { Day } from "@/api";
import { overLimit, trimNote } from "./book";
import { dayTitle } from "./words";

/** Whether Save does anything: a new note needs words; an edit may empty a note (deleting it); neither may be too long. */
export function canSave(text: string, editing: boolean): boolean {
  return overLimit(text) === null && (editing || trimNote(text) !== "");
}

/** The editor's Save button: Delete for an edit emptied, which deletes the note once you say so. */
export function saveLabel(text: string, editing: boolean): "Save" | "Delete" {
  return editing && trimNote(text) === "" ? "Delete" : "Save";
}

/** The editor's title: Quick note, or the edited note's day (`day`). */
export function editorTitle(day: Day | null, now: Date = new Date()): string {
  return day === null ? "Quick note" : dayTitle(day, now);
}

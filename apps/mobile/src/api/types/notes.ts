import type { Author } from "../wire";
import type { Day, Instant } from "./common";

/**
 * One note of the diary (`opensecond_api::notes::Note`): yours (`who` is OWNER) or the assistant's own entry for its day
 * (`who` is ASSISTANT), which no client can change.
 */
export interface Note {
  /** Its uid, given by the device that wrote it: sending it again is harmless. */
  uid: string;
  who: Author;
  /** The day it was written, as the server files it. */
  day: Day;
  /** When it was written, on the writing device's clock: a note written offline keeps its time. */
  at: Instant;
  text: string;
  /** When the server first had it. */
  created: Instant;
  /** When the server last changed it. */
  updated: Instant;
}

/** GET /api/notes: every note, newest first. */
export interface NotesPage {
  notes: Note[];
}

/** POST /api/notes: a new note (a new uid) or an edit (a known one), which keeps its time and day; empty text deletes it. */
export interface NoteSave {
  uid: string;
  /** Trimmed by the server; at most 20,000 UTF-16 units. */
  text: string;
  /** When it was written; left out (or in the future): now. */
  at?: Instant;
}

/** POST /api/notes's answer: the note as saved, or null when it was deleted (or there was nothing to delete). */
export interface NoteSaved {
  ok: boolean;
  note: Note | null;
}

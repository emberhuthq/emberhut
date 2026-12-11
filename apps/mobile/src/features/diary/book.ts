/**
 * The diary on this phone: the server's notes with your changes it hasn't taken yet on top, so a note written offline
 * shows (and lasts across launches) until it is sent. As the desktop app keeps it.
 *
 * The outbox holds each changed note as it should be, by its uid; empty text is a deletion. A note is sent by its uid, so
 * sending it twice is harmless. A note the server refused for good (too long, or any other refusal it won't change its
 * mind on) is kept too, with the server's reason, so its words are never lost: it shows until it is changed and saved
 * again. The quick note's draft is kept here too, so closing it without saving loses nothing.
 *
 * Every function is pure: a change answers a new book, or null when nothing changed.
 */

import { ASSISTANT, OWNER, type Day, type Note, type NoteSave } from "@/api";
import { dayOf } from "./words";

/** The longest note the server takes, in UTF-16 units once trimmed (`opensecond_api::notes::MAX_NOTE_LEN`). */
export const MAX_NOTE_LEN = 20_000;

/** A note the server refused for good, kept so its words aren't lost. */
export interface Refused {
  /** The note as it was written. */
  note: Note;
  /** Why, worded for you (the server's own words when it gave them). */
  why: string;
}

export interface Book {
  /** The notes as the server last sent them. */
  notes: Note[];
  /** The changes not taken yet, by uid: each note as it should be (empty text: deleted). */
  outbox: Record<string, Note>;
  /** What was being written in the quick note when it closed unsaved. */
  draft: string;
  /** The notes the server refused for good, by uid; none is sent again until it is changed. */
  refused: Record<string, Refused>;
}

export const emptyBook: Book = { notes: [], outbox: {}, draft: "", refused: {} };

/** One day of the diary: its notes in the order they were written, the assistant's entry last. */
export interface DiaryDay {
  day: Day;
  notes: Note[];
}

/** What a new note takes: its uid and the time it is written (its day is that time's on this phone). */
export interface NewNote {
  uid: string;
  now: Date;
}

// Unicode's White_Space, as the server's Rust `trim` takes it (JavaScript's `trim` also takes the BOM).
const SPACE = "\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000";
const edges = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "gu");

/** `text` trimmed as the server trims a note. */
export function trimNote(text: string): string {
  return text.replace(edges, "");
}

/** How many UTF-16 units `text` has once trimmed: what the server counts. */
export function noteLength(text: string): number {
  return trimNote(text).length;
}

/** How much longer than the server takes `text` is, in UTF-16 units once trimmed; null when it fits. */
export function overLimit(text: string): number | null {
  const over = noteLength(text) - MAX_NOTE_LEN;
  return over > 0 ? over : null;
}

export const isAssistants = (note: Note): boolean => note.who === ASSISTANT;

const byNewest = (a: Note, b: Note) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);
const byUid = (a: Note, b: Note) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0);

/** The notes the diary shows: the server's, with the changes not sent yet applied, newest first. */
export function shown(book: Book): Note[] {
  const byId = new Map<string, Note>(book.notes.map((note) => [note.uid, note]));
  for (const [uid, refused] of Object.entries(book.refused)) byId.set(uid, refused.note);
  for (const [uid, note] of Object.entries(book.outbox)) {
    if (note.text === "") byId.delete(uid);
    else byId.set(uid, note);
  }
  return [...byId.values()].sort(byUid).sort(byNewest);
}

/** The days, newest first; in each your notes in the order written, the assistant's entry last. */
export function days(book: Book): DiaryDay[] {
  const byDay = new Map<Day, Note[]>();
  for (const note of shown(book)) {
    const notes = byDay.get(note.day);
    if (notes) notes.push(note);
    else byDay.set(note.day, [note]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, notes]) => ({
      day,
      notes: notes.sort((a, b) => Number(isAssistants(a)) - Number(isAssistants(b)) || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)),
    }));
}

/** Your own notes of `day`, newest first (the quick note lists today's under its field). */
export function ownNotesOf(book: Book, day: Day): Note[] {
  return shown(book).filter((note) => note.day === day && !isAssistants(note));
}

/** A note shown, by its uid. */
export function noteOf(book: Book, uid: string): Note | undefined {
  return shown(book).find((note) => note.uid === uid);
}

/** Whether the server hasn't taken the latest change to `uid` yet. */
export const isUnsent = (book: Book, uid: string): boolean => uid in book.outbox;

/** Whether changes wait to be sent. */
export const hasUnsent = (book: Book): boolean => Object.keys(book.outbox).length > 0;

/** Why the server refused the note `uid` as it shows now, if it did. */
export function refusal(book: Book, uid: string): string | null {
  if (uid in book.outbox) return null;
  return book.refused[uid]?.why ?? null;
}

/** Keeps `draft` for the next quick note; null when it is the same. */
export function setDraft(book: Book, draft: string): Book | null {
  return book.draft === draft ? null : { ...book, draft };
}

/**
 * Writes a new note (`editing` null) or changes one, which keeps its time and day; empty text deletes an edited note, and
 * is no new note. A new note takes `fresh`'s uid and time, and its day on this phone. A text longer than the server takes
 * isn't saved, and the assistant's entries aren't yours to change. Null when nothing changed.
 */
export function save(book: Book, text: string, editing: string | null, fresh: NewNote): Book | null {
  if (overLimit(text) !== null) return null;
  const words = trimNote(text);
  let note: Note;
  if (editing !== null) {
    const known = noteOf(book, editing);
    if (!known || known.text === words || isAssistants(known)) return null;
    note = { ...known, text: words };
  } else {
    if (words === "") return null;
    const at = fresh.now.toISOString();
    note = { uid: fresh.uid, who: OWNER, day: dayOf(fresh.now), at, text: words, created: at, updated: at };
  }
  // Changed again, a refused note is sent again as it is now.
  const { [note.uid]: _dropped, ...refused } = book.refused;
  return { ...book, refused, outbox: { ...book.outbox, [note.uid]: note } };
}

/** The changes to send, oldest first. */
export function toSend(book: Book): NoteSave[] {
  return Object.values(book.outbox)
    .sort(byUid)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map((note) => ({ uid: note.uid, text: note.text, at: note.at }));
}

/** Takes `sent`'s note out of the outbox, if it is still the one sent. */
function leaveOutbox(book: Book, sent: NoteSave): { book: Book; note: Note } | null {
  const note = book.outbox[sent.uid];
  if (!note || note.text !== sent.text) return null;
  const { [sent.uid]: _gone, ...outbox } = book.outbox;
  return { book: { ...book, outbox }, note };
}

/**
 * The server took `sent`, keeping `kept` (its copy; null for a deletion): it leaves the outbox, unless it changed again
 * meanwhile, and the server's notes take it at once (added or replaced, or gone for empty text), so it doesn't vanish or
 * come back until the diary is read again. Null when it changed meanwhile.
 */
export function sent(book: Book, sentNote: NoteSave, kept: Note | null): Book | null {
  const left = leaveOutbox(book, sentNote);
  if (!left) return null;
  const note = kept && kept.uid === left.note.uid ? kept : left.note;
  const at = left.book.notes.findIndex((known) => known.uid === note.uid);
  let notes = left.book.notes;
  if (at >= 0) notes = note.text === "" ? notes.filter((_, i) => i !== at) : notes.map((known, i) => (i === at ? note : known));
  else if (note.text !== "") notes = [note, ...notes];
  return { ...left.book, notes };
}

/**
 * The server refused `sent` for good, saying `why`: it leaves the outbox, unless it changed again meanwhile, and is kept
 * as written with the reason, so its words still show (a refused deletion just leaves the note as the server has it).
 */
export function refused(book: Book, sentNote: NoteSave, why: string): Book | null {
  const left = leaveOutbox(book, sentNote);
  if (!left) return null;
  if (left.note.text === "") return left.book;
  return { ...left.book, refused: { ...left.book.refused, [left.note.uid]: { note: left.note, why } } };
}

/** The server's notes, as it sent them now; null when they are the same. */
export function takeNotes(book: Book, notes: Note[]): Book | null {
  return JSON.stringify(book.notes) === JSON.stringify(notes) ? null : { ...book, notes };
}

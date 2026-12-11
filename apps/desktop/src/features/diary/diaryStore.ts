import type { Note } from "@/api/types.ts";
import { PREVIEW_NOTES } from "@/features/phase4PreviewData.ts";

export const MAX_NOTE_LEN = 20_000;
const PREVIEW_STORAGE_KEY = "opensecond.diary.preview.v1";
const LIVE_STORAGE_KEY = "opensecond.diary.live.v1";

function keyForMode(isPreview: boolean): string {
  return isPreview ? PREVIEW_STORAGE_KEY : LIVE_STORAGE_KEY;
}

export interface DiaryBook {
  notes: Note[];
  outbox: Record<string, Note>;
  refused: Record<string, { note: Note; why: string }>;
  draft: string;
}

export function generateNoteUid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `n-${Date.now().toString(16)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function localIsoDayNow(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function loadDiaryBook(isPreview: boolean): DiaryBook {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(keyForMode(isPreview));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DiaryBook>;
        return {
          notes: Array.isArray(parsed.notes) ? parsed.notes : isPreview ? [...PREVIEW_NOTES] : [],
          outbox: parsed.outbox ?? {},
          refused: parsed.refused ?? {},
          draft: typeof parsed.draft === "string" ? parsed.draft : "",
        };
      }
    } catch {
      // Ignore corrupt local storage
    }
  }
  return {
    notes: isPreview ? [...PREVIEW_NOTES] : [],
    outbox: {},
    refused: {},
    draft: "",
  };
}

export function saveDiaryBook(book: DiaryBook, isPreview = false): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(keyForMode(isPreview), JSON.stringify(book));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeBookNotes(book: DiaryBook): Note[] {
  const map = new Map<string, Note>();
  for (const n of book.notes) map.set(n.uid, n);
  for (const [uid, entry] of Object.entries(book.refused)) {
    map.set(uid, entry.note);
  }
  for (const [uid, n] of Object.entries(book.outbox)) {
    if (!n.text.trim()) map.delete(uid);
    else map.set(uid, n);
  }
  return [...map.values()];
}

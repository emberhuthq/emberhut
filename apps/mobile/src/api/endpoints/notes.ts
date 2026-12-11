import type { OpenSecondHttp } from "../http";
import type { NoteSave, NoteSaved, NotesPage } from "../types";

export function noteEndpoints(http: OpenSecondHttp) {
  return {
    /** GET /api/notes: every note, newest first, the assistant's daily entries among them. A 404 is an older server. */
    list(signal?: AbortSignal): Promise<NotesPage> {
      return http.get<NotesPage>("/api/notes", undefined, { signal });
    },
    /**
     * POST /api/notes: saves a note by its uid, so sending it twice is harmless; empty text deletes it. A refusal (a bad
     * uid, a text over 20,000 characters) is a 400 with the server's reason.
     */
    save(note: NoteSave): Promise<NoteSaved> {
      return http.post<NoteSaved>("/api/notes", note);
    },
  };
}

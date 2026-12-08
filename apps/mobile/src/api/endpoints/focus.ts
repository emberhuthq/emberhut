import type { EmberhutHttp } from "../http";
import type { FocusConfigUpdate, FocusConfigView, FocusTestResult, LiteTokenReply } from "../types";

/** A test reads a sample message with the model: give it longer than the usual 15 s. */
const testMs = 30_000;

export function focusEndpoints(http: EmberhutHttp) {
  return {
    /** GET /api/plugins/focus/config: how Focus reads messages, and how that stands now. */
    config(signal?: AbortSignal): Promise<FocusConfigView> {
      return http.get<FocusConfigView>("/api/plugins/focus/config", undefined, { signal });
    },
    /** PUT /api/plugins/focus/config: a new way to read them; a key sent is saved, never sent back. */
    setConfig(update: FocusConfigUpdate): Promise<FocusConfigView> {
      return http.put<FocusConfigView>("/api/plugins/focus/config", update);
    },
    /** POST /api/plugins/focus/test: reads a sample message with `update` unsaved, or with what is saved. */
    test(update?: FocusConfigUpdate): Promise<FocusTestResult> {
      return http.post<FocusTestResult>("/api/plugins/focus/test", update ?? {}, { timeoutMs: testMs });
    },
    /** PUT /api/account/lite-token: the account's sign-in token for Ember Lite, held in memory there (null: signed out). */
    putLiteToken(token: string | null): Promise<LiteTokenReply> {
      return http.put<LiteTokenReply>("/api/account/lite-token", { token });
    },
  };
}

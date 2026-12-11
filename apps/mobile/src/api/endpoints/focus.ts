import type { OpenSecondHttp } from "../http";
import type { FocusConfigUpdate, FocusConfigView, LiteTokenReply } from "../types";

export function focusEndpoints(http: OpenSecondHttp) {
  return {
    /** GET /api/plugins/focus/config: whether Focus is on, and how it stands now. */
    config(signal?: AbortSignal): Promise<FocusConfigView> {
      return http.get<FocusConfigView>("/api/plugins/focus/config", undefined, { signal });
    },
    /** PUT /api/plugins/focus/config: turns Focus on or off; the answer is how it stands after. */
    setConfig(update: FocusConfigUpdate): Promise<FocusConfigView> {
      return http.put<FocusConfigView>("/api/plugins/focus/config", update);
    },
    /** PUT /api/account/lite-token: the account's sign-in token for Ember Lite, held in memory there (null: signed out). */
    putLiteToken(token: string | null): Promise<LiteTokenReply> {
      return http.put<LiteTokenReply>("/api/account/lite-token", { token });
    },
  };
}

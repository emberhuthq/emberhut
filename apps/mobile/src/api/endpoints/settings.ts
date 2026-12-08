import type { EmberhutHttp } from "../http";
import type {
  AccountUseResult,
  BuiltinAiTestResult,
  BuiltinAiUpdate,
  BuiltinAiView,
  EnvironmentsPage,
  FactsPage,
  EmberhutState,
  RemoveAccountResult,
  Reply,
  SettingsChange,
  SwitchAction,
  SwitchPage,
} from "../types";

/** A test reads a sample message with the model: give it longer than the usual 15 s. */
const builtinAiTestMs = 30_000;

export function settingsEndpoints(http: EmberhutHttp) {
  return {
    /** GET /api/settings/builtin-ai: how the built-in services (Focus, Memory, Guided Setup) run, and what runs now. */
    builtinAi(signal?: AbortSignal): Promise<BuiltinAiView> {
      return http.get<BuiltinAiView>("/api/settings/builtin-ai", undefined, { signal });
    },
    /** PUT /api/settings/builtin-ai: a new choice; a key sent is saved, never sent back. */
    setBuiltinAi(update: BuiltinAiUpdate): Promise<BuiltinAiView> {
      return http.put<BuiltinAiView>("/api/settings/builtin-ai", update);
    },
    /** POST /api/settings/builtin-ai/test: reads a sample message with `update` unsaved, or with what is saved. */
    testBuiltinAi(update?: BuiltinAiUpdate): Promise<BuiltinAiTestResult> {
      return http.post<BuiltinAiTestResult>("/api/settings/builtin-ai/test", update ?? {}, { timeoutMs: builtinAiTestMs });
    },
    /** POST /api/settings: answers the whole state of `change.room` (or Main). */
    apply(change: SettingsChange): Promise<Reply & EmberhutState> {
      return http.post<Reply & EmberhutState>("/api/settings", change, { timeoutMs: 30_000 });
    },
    facts(): Promise<FactsPage> {
      return http.get<FactsPage>("/api/facts");
    },
    switches(): Promise<SwitchPage> {
      return http.get<SwitchPage>("/api/switches");
    },
    setSwitch(action: SwitchAction): Promise<SwitchPage> {
      return http.post<SwitchPage>("/api/switches", action, { timeoutMs: 30_000 });
    },
    environments(): Promise<EnvironmentsPage> {
      return http.get<EnvironmentsPage>("/api/environments", undefined, { timeoutMs: 30_000 });
    },
    checkEnvironment(id: string, kind: string): Promise<EnvironmentsPage> {
      return http.post<EnvironmentsPage>("/api/environments/check", { id, kind }, { timeoutMs: 60_000 });
    },
    /** Pins Emberhut to an account, or "auto" for the one with the most room. */
    useAccount(account: string): Promise<AccountUseResult> {
      return http.post<AccountUseResult>("/api/accounts/use", { account });
    },
    /** Takes an account off every device (or `machine` only); each device's CLI login folder stays on disk. */
    removeAccount(id: string, machine?: string): Promise<RemoveAccountResult> {
      return http.delete<RemoveAccountResult>(`/api/accounts/${encodeURIComponent(id)}`, {
        query: machine ? { machine } : undefined,
        timeoutMs: 30_000,
      });
    },
    /** Every account's use checked now (at most once in 2 minutes on the server); the state brings the numbers. */
    checkUsage(): Promise<Reply> {
      return http.post<Reply>("/api/usage/check");
    },
  };
}

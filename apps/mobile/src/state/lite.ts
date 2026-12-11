import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { LiteError, type LiteClient, type LiteErrorKind, type LiteRole } from "@/lite/client";

export interface LiteChatMessage {
  id: string;
  role: LiteRole;
  text: string;
  createdAt: string;
}

export interface LiteDeps {
  client: LiteClient;
  storage: StateStorage;
  newId: () => string;
  now?: () => Date;
}

export interface LiteState {
  /** User entered mobile-first Ember Lite without pairing a computer yet (persisted across launches). */
  mobileFirstMode: boolean;
  /** Stateless in-memory chat messages (never persisted across launches). */
  messages: LiteChatMessage[];
  sending: boolean;
  error: string | null;
  errorKind: LiteErrorKind | null;
  enterLiteMode: () => void;
  exitLiteMode: () => void;
  send: (text: string) => Promise<boolean>;
  clear: () => void;
  dismissError: () => void;
}

/**
 * Stateless Ember Lite store: persists only `mobileFirstMode` so phone-first users stay in the app across launches
 * until they link a Home computer; chat turns live strictly in memory.
 */
export function createLiteStore(deps: LiteDeps) {
  const now = deps.now ?? (() => new Date());
  return createStore<LiteState>()(
    persist(
      (set, get) => ({
        mobileFirstMode: false,
        messages: [],
        sending: false,
        error: null,
        errorKind: null,

        enterLiteMode() {
          set({ mobileFirstMode: true, error: null, errorKind: null });
        },

        exitLiteMode() {
          set({ mobileFirstMode: false, error: null, errorKind: null });
        },

        async send(rawText) {
          const text = rawText.trim();
          if (text === "" || get().sending) return false;
          const userMsg: LiteChatMessage = {
            id: deps.newId(),
            role: "user",
            text,
            createdAt: now().toISOString(),
          };
          const nextHistory = [...get().messages, userMsg];
          set({ messages: nextHistory, sending: true, error: null, errorKind: null });
          try {
            const reply = await deps.client.complete(nextHistory.map((m) => ({ role: m.role, content: m.text })));
            const assistantMsg: LiteChatMessage = {
              id: deps.newId(),
              role: "assistant",
              text: reply,
              createdAt: now().toISOString(),
            };
            set((s) => ({
              messages: [...s.messages, assistantMsg],
              sending: false,
              error: null,
              errorKind: null,
            }));
            return true;
          } catch (cause) {
            const errorKind: LiteErrorKind = cause instanceof LiteError ? cause.kind : "network";
            const error = cause instanceof Error && cause.message.trim() !== "" ? cause.message : "Could not reach Ember Lite.";
            set((s) => ({
              messages: s.messages.filter((m) => m.id !== userMsg.id),
              sending: false,
              error,
              errorKind,
            }));
            return false;
          }
        },

        clear() {
          set({ messages: [], error: null, errorKind: null });
        },

        dismissError() {
          set({ error: null, errorKind: null });
        },
      }),
      {
        name: "opensecond.lite",
        version: 1,
        storage: createJSONStorage(() => deps.storage),
        // Chat history is stateless; only the mobile-first onboarding flag persists on-device.
        partialize: ({ mobileFirstMode }) => ({ mobileFirstMode }),
      },
    ),
  );
}

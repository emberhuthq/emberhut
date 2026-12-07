import { describe, expect, it } from "vitest";
import type { StateStorage } from "zustand/middleware";
import { LiteError } from "@/lite/client";
import { createLiteStore } from "./lite";

function memoryStorage(): StateStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("stateless Ember Lite store", () => {
  it("persists mobileFirstMode while keeping chat history stateless in memory", async () => {
    const storage = memoryStorage();
    let seq = 0;
    const store1 = createLiteStore({
      storage,
      newId: () => `msg-${++seq}`,
      client: {
        complete: async () => "Stateless reply",
      },
    });

    store1.getState().enterLiteMode();
    expect(await store1.getState().send("Hello Lite")).toBe(true);
    expect(store1.getState().messages).toHaveLength(2);
    expect(store1.getState().messages[1]!.text).toBe("Stateless reply");

    // Rehydrate in a fresh store: mobileFirstMode survives, messages start empty.
    const store2 = createLiteStore({
      storage,
      newId: () => `msg-${++seq}`,
      client: {
        complete: async () => "Unused",
      },
    });
    await store2.persist.rehydrate();
    expect(store2.getState().mobileFirstMode).toBe(true);
    expect(store2.getState().messages).toEqual([]);

    store2.getState().exitLiteMode();
    expect(store2.getState().mobileFirstMode).toBe(false);
  });

  it("drops the optimistic user bubble and surfaces errorKind when completion fails", async () => {
    const storage = memoryStorage();
    let seq = 0;
    const store = createLiteStore({
      storage,
      newId: () => `msg-${++seq}`,
      client: {
        complete: async () => {
          throw new LiteError("auth", "Sign in required");
        },
      },
    });

    expect(await store.getState().send("Can you check my tasks?")).toBe(false);
    expect(store.getState().messages).toEqual([]);
    expect(store.getState().error).toBe("Sign in required");
    expect(store.getState().errorKind).toBe("auth");

    store.getState().dismissError();
    expect(store.getState().error).toBeNull();
  });
});

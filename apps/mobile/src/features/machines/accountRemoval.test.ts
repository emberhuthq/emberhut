import { describe, expect, it, vi } from "vitest";
import type { AlertButton } from "react-native";
import { askToRemoveAccount, removalNote } from "./accountRemoval";

vi.mock("react-native", () => ({}));

describe("askToRemoveAccount", () => {
  it("confirms natively, says the CLI login folder stays, and removes only on Remove", () => {
    const calls: { title: string; message?: string; buttons?: AlertButton[] }[] = [];
    const remove = vi.fn();
    askToRemoveAccount((title, message, buttons) => calls.push({ title, message, buttons }), { name: "Work" }, "Build box", remove);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.title).toBe("Remove Work?");
    expect(call?.message).toContain("Build box");
    expect(call?.message).toContain("local CLI login folder stays on disk");
    expect(call?.buttons?.map((b) => [b.text, b.style])).toEqual([
      ["Cancel", "cancel"],
      ["Remove", "destructive"],
    ]);
    expect(remove).not.toHaveBeenCalled();
    call?.buttons?.[1]?.onPress?.();
    expect(remove).toHaveBeenCalledOnce();
  });
});

describe("removalNote", () => {
  it("is quiet when every device took it off and names the ones that couldn't be reached", () => {
    expect(removalNote({ offlineMachines: [] })).toBeNull();
    expect(removalNote({ offlineMachines: ["laptop"] })?.message).toBe(
      "laptop couldn't be reached and still has it. Remove it again once online.",
    );
    expect(removalNote({ offlineMachines: ["laptop", "mini"] })?.message).toContain("laptop, mini couldn't be reached and still have it");
  });
});

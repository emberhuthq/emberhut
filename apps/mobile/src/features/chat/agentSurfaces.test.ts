import { describe, expect, it } from "vitest";
import type { Approval, ChatMsg } from "@/api";
import { builtInTheme } from "@/theme/builtIn";
import { paletteFrom } from "@/theme/colors";
import { radiusFor, type, typeFor } from "@/theme/tokens";
import {
  HELPER_GLYPHS,
  USER_TURN_GAP,
  approvalNeedsFullReview,
  formatWorkedFor,
  helperHueColor,
  helperIdentity,
  helperStatusWord,
  needsYouCardSurface,
  phaseWord,
  recapLabel,
  roomApprovalAsk,
  userBubbleSurface,
  workedDurationMs,
} from "./agentSurfaces";
import { composerFieldRadius } from "./composerSurface";

const approval = (over: Partial<Approval> = {}): Approval =>
  ({
    id: 1,
    agent: "main",
    kind: "post",
    target: "#design",
    summary: "Post the notes",
    payloadHash: "sha256:abc",
    approver: "owner",
    state: "pending",
    waitsOnOwner: true,
    createdAt: "2026-12-03T06:40:00Z",
    ...over,
  }) as Approval;

describe("mobile agent surfaces", () => {
  it("shapes your bubble, the composer and the Needs you card like the desktop", () => {
    const colors = paletteFrom(builtInTheme.tokens.dark, "dark");
    const radius = radiusFor("balanced");
    const bubble = userBubbleSurface(colors, radius);
    expect(bubble.borderRadius).toBe(22);
    expect(bubble.backgroundColor).toBe(colors.bubbleMine);
    expect(composerFieldRadius(radius)).toBe(28);
    const card = needsYouCardSurface(colors, radius, 0.5);
    expect(card.borderRadius).toBe(28);
    expect(card.paddingHorizontal).toBe(20);
    expect(USER_TURN_GAP).toBe(40);
  });

  it("speaks in the 14.5/22 chat voice on both platforms", () => {
    expect(type.chat).toEqual({ fontSize: 14.5, lineHeight: 22, fontWeight: "400" });
    expect(typeFor("android").chat.fontSize).toBe(14.5);
    expect(typeFor("ios", "editorial").chat.lineHeight).toBe(22);
  });

  it("recaps the turn as Worked for, from your turn to the traced reply", () => {
    expect(formatWorkedFor(64_000)).toBe("1m 4s");
    expect(formatWorkedFor(9_000)).toBe("9s");
    expect(recapLabel(64_000, 3)).toBe("Worked for 1m 4s");
    expect(recapLabel(null, 3)).toBe("Worked through 3 steps");
    const chat = [
      { id: 1, mine: true, text: "Go", time: "", at: "2026-12-03T06:41:00Z" },
      {
        id: 2,
        mine: false,
        text: "Done",
        time: "",
        at: "2026-12-03T06:42:04Z",
        trace: { steps: 2, files: 0, added: 0, removed: 0, commands: 0 },
      },
    ] as ChatMsg[];
    expect(workedDurationMs(chat, 1)).toBe(64_000);
    expect(workedDurationMs(chat, 0)).toBeNull();
  });

  it("holds the latest concrete step instead of snapping back to Thinking between tool calls", () => {
    const steps = [
      { kind: "tool", label: "Reading files…" },
      { kind: "tool", label: "Creating release task" },
      { kind: "thinking", label: "Weighing options" },
    ];
    expect(phaseWord("Thinking…", null, steps)).toBe("Creating release task");
    expect(phaseWord("Thinking…", null, [], [{ summary: "Created release task" }])).toBe("Created release task");
    expect(phaseWord("Running checks…", null, steps)).toBe("Running checks");
    expect(phaseWord("Thinking…", null, [], [])).toBe("Thinking");
  });

  it("shows one phase word, never a generic one, and stable helper identities", () => {
    expect(phaseWord("Working…", "Recalling team preferences")).toBe("Recalling team preferences");
    expect(phaseWord("Reading files…", null)).toBe("Reading files");
    expect(phaseWord(null, null)).toBe("Thinking");
    const id = helperIdentity("sub-7");
    expect(helperIdentity("sub-7")).toEqual(id);
    expect(HELPER_GLYPHS).toContain(id.glyph);
    const colors = paletteFrom(builtInTheme.tokens.light, "light");
    expect(helperHueColor(colors, 3)).toBe(colors.agentHue3);
    expect(helperStatusWord("done")).toBe("finished");
    expect(helperStatusWord("running")).toBe("working");
  });

  it("keeps money, credentials and files out of the one-tap path and asks in the right room", () => {
    expect(approvalNeedsFullReview(approval())).toBe(false);
    expect(approvalNeedsFullReview(approval({ kind: "payment" }))).toBe(true);
    expect(approvalNeedsFullReview(approval({ amountCents: 500 }))).toBe(true);
    const agents = [{ id: "steward", room: 4 }];
    const list = [approval({ id: 2, createdAt: "2026-12-03T06:41:00Z" }), approval({ id: 3, agent: "steward" }), approval({ id: 1 })];
    expect(roomApprovalAsk(list, agents, 1, 1)?.id).toBe(1);
    expect(roomApprovalAsk(list, agents, 4, 1)?.id).toBe(3);
    expect(roomApprovalAsk(list, agents, 9, 1)).toBeUndefined();
  });
});

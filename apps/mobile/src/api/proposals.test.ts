import { describe, expect, it } from "vitest";
import { fakeApi, json } from "@/test/fakes";

describe("task proposals API client", () => {
  it("starts and dismisses a proposal in its room and reads it back", async () => {
    const { server, api } = fakeApi();
    server.on("POST", "/api/rooms/2/proposals/7/start", () =>
      json(200, {
        ok: true,
        proposal: {
          id: 7,
          kind: "task",
          title: "Tidy the notes",
          summary: "Group the fixes.",
          state: "started",
          taskId: 42,
          taskKey: "E-42",
          threadRoom: 9,
        },
      }),
    );
    server.on("POST", "/api/rooms/2/proposals/8/dismiss", () =>
      json(200, {
        ok: true,
        proposal: { id: 8, kind: "routine", title: "Weekly check", summary: "Look over the week.", state: "dismissed" },
      }),
    );

    const started = await api.chat.settleProposal(2, 7, "start");
    expect(started.proposal.state).toBe("started");
    expect(started.proposal.threadRoom).toBe(9);
    const dismissed = await api.chat.settleProposal(2, 8, "dismiss");
    expect(dismissed.proposal.state).toBe("dismissed");
  });
});

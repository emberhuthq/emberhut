import type { FocusExtractionStatusView, FocusRoomStateResponse } from "@/api/types.ts";

/** Preview Mode data for the Focus rail and settings, loaded only when there is no server. */
export const PREVIEW_FOCUS_STATUS: FocusExtractionStatusView = {
  enabled: true,
  mode: "auto_lite",
  configuredMode: "auto_lite",
  label: "Ember Lite",
  perceiveReady: false,
  structuredConfigured: false,
  abstainedTurns: 0,
};

export function previewFocusRoomState(roomId: number): FocusRoomStateResponse {
  const at = 1765000000;
  return {
    roomId,
    scopeId: `room:${roomId}`,
    activeFrameId: "release-notes",
    stack: ["release-notes"],
    returnStack: [],
    frames: [
      {
        id: "release-notes",
        title: "Alpha 14 release notes",
        summary: "Draft the notes and group the changelog by area.",
        status: "active",
        priority: 1,
        pinned: true,
        keywords: [],
        constraints: [],
        progress: 0.5,
        completedWeight: 2,
        totalWeight: 4,
        readyStepCount: 1,
        blockedStepCount: 0,
        descendantCount: 0,
        activation: 0.9,
        recentTurnCount: 3,
        updatedAt: at,
        origin: "semantic",
      },
    ],
    steps: ["Collect merged changes", "Group by area", "Write the summary", "Ask for approval"].map((title, i) => ({
      id: `s${i + 1}`,
      frameId: "release-notes",
      title,
      status: i < 2 ? "done" : i === 2 ? "doing" : "todo",
      weight: 1,
      ready: i === 2,
      blockedBy: i === 3 ? ["step:s3"] : [],
      updatedAt: at,
    })),
    edges: [],
    candidates: [],
    recentSignals: [],
    updatedAt: at,
    extraction: PREVIEW_FOCUS_STATUS,
  };
}

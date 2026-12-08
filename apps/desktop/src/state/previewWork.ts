import type { Issue } from "@/api/types.ts";

/** A local ISO day some days from a base day (local calendar, like the Tasks page's "today"). */
function localDay(offset: number, base: Date): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, 12);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function personal(id: number, title: string, extra: Partial<Issue>, base: Date): Issue {
  return {
    id,
    key: `E-${id}`,
    title,
    owner: "owner",
    status: "todo",
    section: "not_started",
    priority: 2,
    today: false,
    updated: new Date(base.getTime() - (id % 17) * 3_600_000).toISOString(),
    ...extra,
  };
}

/** Preview Mode's own list: a realistic spread over Today, Upcoming, Anytime and Done, dated from today. */
export function previewPersonalTasks(base = new Date()): Issue[] {
  const day = (n: number) => localDay(n, base);
  const at = (hoursAgo: number) => new Date(base.getTime() - hoursAgo * 3_600_000).toISOString();
  return [
    personal(
      310,
      "Renew the developer membership before it lapses",
      { pid: 13, project: "Release Pipeline", size: "S", deadline: day(-1), priority: 1 },
      base,
    ),
    personal(
      311,
      "Review the onboarding copy before the beta invite",
      { pid: 11, project: "Design System", size: "M", deadline: day(0), priority: 1 },
      base,
    ),
    personal(312, "Reply to Maya about the launch interview", { size: "S", today: true }, base),
    personal(313, "Sketch the pricing page layout", { pid: 11, project: "Design System", size: "L", today: true }, base),
    personal(314, "Prepare the December investor update", { size: "M", deadline: day(1) }, base),
    personal(315, "Book flights for the design offsite", { size: "S", deadline: day(3) }, base),
    personal(316, "Record the desktop walkthrough video", { pid: 13, project: "Release Pipeline", size: "L", deadline: day(5) }, base),
    personal(317, "Dentist check-up", { size: "S", deadline: day(9) }, base),
    personal(318, "Read the local-first sync paper", { size: "M" }, base),
    personal(319, "Try the tablet layout on a real device", { pid: 10, project: "Desktop Shell", size: "M" }, base),
    personal(320, "Tidy the shared drive folders", { size: "S", priority: 3 }, base),
    personal(321, "Pick the beta tester list", { size: "S", status: "done", section: "done", doneAt: at(3) }, base),
    personal(
      322,
      "Approve the new app icon",
      { pid: 11, project: "Design System", size: "S", status: "done", section: "done", doneAt: at(26) },
      base,
    ),
  ];
}

/**
 * Preview Mode's assistant threads: one running in the Design System room, one waiting on you and one not started.
 * `idle` stops the running one, so nothing is live.
 */
export function previewAgentThreads(base = new Date(), idle = false): Issue[] {
  const at = (minutesAgo: number) => new Date(base.getTime() - minutesAgo * 60_000).toISOString();
  return [
    {
      id: 301,
      key: "E-301",
      title: "Ship the onboarding checklist redesign",
      owner: "assistant",
      status: idle ? "todo" : "working",
      section: idle ? "not_started" : "running",
      priority: 1,
      today: false,
      pid: 11,
      project: "Design System",
      size: "M",
      updated: at(2),
      live: idle ? { state: "todo", alarm: false } : { state: "running", alarm: false, since: at(14), doing: "Writing component tests" },
      plan: { done: 3, total: 7, current: { id: 3104, title: "Write component tests", state: "doing" } },
    },
    {
      id: 302,
      key: "E-302",
      title: "Choose the empty-state illustration style",
      owner: "assistant",
      status: "waiting",
      section: "needs_you",
      priority: 2,
      today: false,
      pid: 11,
      project: "Design System",
      size: "S",
      updated: at(48),
      action: "Pick one of the three styles",
      plan: { done: 2, total: 4, current: { id: 3203, title: "Wait for a style pick", state: "doing" } },
    },
    {
      id: 303,
      key: "E-303",
      title: "Audit colour contrast in the light theme",
      owner: "assistant",
      status: "todo",
      section: "not_started",
      priority: 3,
      today: false,
      pid: 11,
      project: "Design System",
      size: "S",
      updated: at(180),
      plan: { done: 0, total: 4 },
    },
  ];
}

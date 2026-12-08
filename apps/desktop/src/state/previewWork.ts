import type { Issue, PlanStep, TaskPage } from "@/api/types.ts";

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
 * Preview Mode's assistant threads in the Design System room: one running, one waiting on you, one ready for review and
 * one not started. `idle` stops the running one, so nothing is live.
 */
export function previewAgentThreads(base = new Date(), idle = false): TaskPage[] {
  const at = (minutesAgo: number) => new Date(base.getTime() - minutesAgo * 60_000).toISOString();
  const steps = (titles: readonly string[], done: number, minutesAgo: number): PlanStep[] =>
    titles.map((title, i) => ({
      id: i + 1,
      title,
      state: i < done ? "done" : i === done ? "doing" : "todo",
      ...(i < done ? { finished: at(minutesAgo - i * 3) } : {}),
      updated: at(minutesAgo - i * 3),
    }));
  const checklist = [
    "Read the current checklist",
    "Sketch the new layout",
    "Build the checklist component",
    "Write component tests",
    "Wire it into onboarding",
    "Check both themes",
    "Open the pull request",
  ];
  const invite = ["Gather the notes", "Outline it", "Write the first draft", "Tighten to 150 words", "Check tone and links"];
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
      plan: { done: 3, total: 7, current: { id: 4, title: "Write component tests", state: "doing" } },
      fullPlan: {
        steps: steps(checklist, 3, 14),
        summary: { done: 3, total: 7, current: { id: 4, title: "Write component tests", state: "doing" } },
      },
      history: [
        { at: at(16), who: "system", text: "Created by assistant" },
        { at: at(15), who: "assistant", text: "Plan set: 7 steps" },
        { at: at(14), who: "owner", text: "Keep the checklist to five items at most, and make each one skippable." },
        { at: at(12), who: "assistant", text: "Ticked: Build the checklist component" },
      ],
    },
    {
      // A run that never said it stopped, though every step is done: the page shows it ready for review, not working.
      id: 304,
      key: "E-304",
      title: "Draft the beta invite email",
      owner: "assistant",
      status: "working",
      section: "running",
      priority: 1,
      today: false,
      pid: 11,
      project: "Design System",
      size: "S",
      updated: at(6),
      live: { state: "running", alarm: false, since: at(52), doing: "Starting worker…" },
      plan: { done: 5, total: 5 },
      fullPlan: { steps: steps(invite, 5, 50), summary: { done: 5, total: 5 } },
      history: [
        { at: at(55), who: "system", text: "Created by assistant" },
        { at: at(54), who: "assistant", text: "Plan set: 5 steps" },
        { at: at(53), who: "owner", text: "Keep it under 150 words, warm, and say what testers get first." },
        { at: at(30), who: "assistant", text: "Ticked: Write the first draft" },
        { at: at(18), who: "assistant", text: "Ticked: Tighten to 150 words" },
        {
          at: at(6),
          who: "assistant",
          text: [
            "The invite is ready: 138 words, warm, and it leads with what testers get first.",
            "",
            "**Subject:** You're in — try it before anyone else",
            "",
            "> Hi {first name}, you're one of the first forty people invited to the beta. You get the new features a week early, and your notes shape what ships.",
            "",
            "- [confirm] The beta opens on Monday — is that still the date?",
            "- [confirm] Should replies go to the team inbox or to you?",
          ].join("\n"),
        },
      ],
      artifacts: [
        { id: 3401, kind: "file", name: "beta-invite.md", caption: "Final draft", url: "/uploads/beta-invite.md", at: at(6) },
        {
          id: 3402,
          kind: "file",
          name: "beta-invite-plain.txt",
          caption: "Plain-text version for the mail tool",
          url: "/uploads/beta-invite-plain.txt",
          at: at(6),
        },
      ],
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

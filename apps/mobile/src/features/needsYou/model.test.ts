import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type Approval, type Decision, type Issue, type OpenSecondState, type Project, type WorkRow } from "@/api";
import {
  activeProjectPills,
  answerLabel,
  askText,
  buildNeedsItems,
  byUrgency,
  cardAction,
  cardAnswers,
  consequencePreview,
  countActiveFilters,
  deckOrderedItems,
  draftToCopy,
  evidenceDetails,
  gateMeta,
  gateOfApproval,
  gateOfRow,
  isBlockingApproval,
  isBlockingRow,
  needsCount,
  needsLineText,
  needsPartsText,
  needsSummary,
  nextProjectAfter,
  parkedProjectsSummary,
  subtasksNote,
  needsGroups,
  needsRows,
  projectBlockedView,
  projectGroups,
  projectPickerGroups,
  projectTimingHint,
  riskTierOfApproval,
  riskTierOfRow,
  splitAsk,
  urgencyBarPercent,
  weightOfItem,
  whenOf,
} from "./model";

const now = new Date(2026, 10, 24, 10);

function issue(id: number, fields: Partial<Issue> = {}): Issue {
  return {
    id,
    key: taskKey(id),
    title: `Task ${id}`,
    owner: ASSISTANT,
    status: "waiting",
    priority: 0,
    today: false,
    updated: "",
    ...fields,
  };
}

function row(task: number, fields: Partial<WorkRow> = {}): WorkRow {
  return { id: `t${task}`, kind: "task", task, title: `Task ${task}`, who: "OpenSecond", state: "waiting", action: "Say yes", ...fields };
}

const state = (working: WorkRow[], issues: Issue[]): OpenSecondState => ({ working, issues }) as OpenSecondState;

describe("when you have to decide", () => {
  it("puts overdue and today in Today, then the week, the month and later; no date is this week", () => {
    expect(whenOf("2026-11-20", now)).toBe("today");
    expect(whenOf("2026-11-24", now)).toBe("today");
    expect(whenOf("2026-11-30", now)).toBe("week");
    expect(whenOf("2026-12-01", now)).toBe("month");
    expect(whenOf("2027-01-10", now)).toBe("later");
    expect(whenOf(null, now)).toBe("week");
  });
});

describe("Needs you cards", () => {
  it("leaves out what you just acted on, what no longer waits, and a row that copies another's ask", () => {
    const issues = [
      issue(1),
      issue(2),
      issue(3, { decision: null, action: `One yes on ${taskKey(1)}` }),
      issue(4, { action: `See ${taskKey(9)}` }),
      issue(9, { status: "done" }),
    ];
    const rows = [row(1), row(2), row(3), row(4), row(5, { state: "running" })];
    expect(needsRows(state(rows, issues), new Set([2])).map((r) => r.task)).toEqual([1]);
  });

  it("counts what waits on you for the badge, Later and paused projects left out", () => {
    const rows = [row(1, { decideBy: "2026-11-24" }), row(2, { decideBy: "2027-03-01" }), row(3, { paused: true }), row(4)];
    expect(needsCount(state(rows, []), new Set(), now)).toBe(2);
  });

  it("counts the approvals waiting on you in the badge, not those waiting on others", () => {
    const pending = (id: number, waitsOnOwner: boolean) =>
      ({
        id,
        agent: "client-a",
        kind: "post",
        target: "t",
        summary: "s",
        payloadHash: "",
        approver: "owner",
        waitsOnOwner,
        state: "pending",
        createdAt: "",
      }) as const;
    const withApprovals = { ...state([row(1)], []), approvals: [pending(1, true), pending(2, false), pending(3, true)] } as OpenSecondState;
    expect(needsCount(withApprovals, new Set(), now)).toBe(3);
  });

  it("badges exactly what the page's sections above Later hold", () => {
    const issues = [issue(1), issue(2, { action: `One yes on ${taskKey(1)}` }), issue(3, { status: "done" }), issue(5)];
    const rows = [row(1, { decideBy: "2026-11-24" }), row(2), row(3), row(4, { decideBy: "2026-12-10" }), row(5, { paused: true }), row(6)];
    const shown = needsGroups(needsRows(state(rows, issues), new Set([6])), now).filter((g) => g.when !== "later");
    expect(needsCount(state(rows, issues), new Set([6]), now)).toBe(shown.reduce((n, g) => n + g.rows.length, 0));
  });

  it("groups by when, a quick yes first, then the soonest, then the newest ask", () => {
    const rows = [
      row(1, { need: "do", decideBy: "2026-11-26" }),
      row(2, { need: "choose", decideBy: "2026-11-25" }),
      row(3, { need: "approve", decideBy: "2026-11-29" }),
      row(4, { need: "choose", decideBy: "2026-11-25", asked: "2026-11-23T10:00:00Z" }),
      row(5, { decideBy: "2026-11-24" }),
      row(6, { decideBy: "2027-02-01" }),
    ];
    expect(needsGroups(rows, now).map((g) => [g.when, g.rows.map((r) => r.task)])).toEqual([
      ["today", [5]],
      ["week", [3, 4, 2, 1]],
      ["later", [6]],
    ]);
  });

  it("groups by project, the one with the most urgent ask first, Other last, Later left out", () => {
    const projects = [
      { id: 1, name: "Garden" },
      { id: 2, name: "Studio" },
      { id: 4, name: "Bakery" },
    ] as Project[];
    const rows = [
      row(1, { pid: 2, decideBy: "2026-11-30" }),
      row(2, { pid: 1, decideBy: "2026-11-28" }),
      row(3, { pid: 2, decideBy: "2026-11-20", need: "do" }),
      row(4, { pid: null, decideBy: "2026-11-21" }),
      row(5, { pid: 1, decideBy: "2026-12-10" }),
      row(6, { pid: 4, decideBy: "2027-02-01" }),
      row(7, { pid: 99, decideBy: "2026-11-25" }),
      row(8, { pid: 1, need: "approve" }),
      row(9, { pid: 1, paused: true }),
    ];
    expect(projectGroups(rows, projects, now).map((g) => [g.name, g.rows.map((r) => r.task)])).toEqual([
      ["Studio", [3, 1]],
      ["Garden", [2, 8, 5]],
      ["Other", [4, 7]],
    ]);
  });

  it("badges exactly what the project sections hold", () => {
    const rows = [
      row(1, { pid: 1, decideBy: "2026-11-24" }),
      row(2, { decideBy: "2027-03-01" }),
      row(3, { paused: true }),
      row(4, { pid: 2 }),
    ];
    const shown = projectGroups(needsRows(state(rows, []), new Set()), [{ id: 1, name: "Garden" }] as Project[], now);
    expect(needsCount(state(rows, []), new Set(), now)).toBe(shown.reduce((n, g) => n + g.rows.length, 0));
  });

  it("orders by urgency: overdue first, then the soonest, a quick yes before a pick on the same day", () => {
    const rows = [
      row(1, { decideBy: "2026-11-26", need: "choose" }),
      row(2, { decideBy: "2026-11-26", need: "approve" }),
      row(3, { decideBy: "2026-11-19" }),
      row(4),
    ];
    expect(byUrgency(rows, now).map((r) => r.task)).toEqual([3, 2, 1, 4]);
  });

  it("answers a quick yes on the card, and not a pick to read, a stale ask or one without an action", () => {
    const fresh = { checked: "2026-11-24T08:00:00Z" };
    const issues = [issue(1, { decision: { question: "Ship it?", options: ["Approve", "No"] } })];
    expect(cardAnswers(row(1, { need: "approve", ...fresh }), issues, now)).toMatchObject({ task: 1, options: ["Approve", "No"] });
    expect(cardAnswers(row(1, { need: "choose", ...fresh }), issues, now)).toBeNull();
    expect(cardAnswers(row(1, { need: "approve", checked: "2026-11-23T08:00:00Z" }), issues, now)).toBeNull();
    expect(cardAnswers(row(1, { need: "approve", action: null, ...fresh }), issues, now)).toBeNull();
  });

  it("answers the task an action names, and offers I did it when there is only something to do", () => {
    const fresh = { checked: "2026-11-24T08:00:00Z", need: "do" as const };
    const issues = [
      issue(7, { action: `One yes on ${taskKey(8)}` }),
      issue(8, { decision: { question: "Pay?", options: ["Pay"] } }),
      issue(9),
    ];
    expect(cardAnswers(row(7, fresh), issues, now)).toMatchObject({ task: 8, options: ["Pay"] });
    expect(cardAnswers(row(9, fresh), issues, now)).toEqual({ task: 9, options: [], decision: null });
    expect(cardAction(row(7), issues)).toBe("Pay?");
    expect(cardAction(row(9, { action: "Log in to the bank" }), issues)).toBe("Log in to the bank");
  });

  it("leaves an X reply to its page, to post first", () => {
    const fresh = { checked: "2026-11-24T08:00:00Z", need: "do" as const };
    const reply = {
      kind: "x_reply",
      x: { post_url: "https://x.com/a/status/1", post_id: "1", replies: [] },
    } as unknown as WorkRow["reply"];
    expect(cardAnswers(row(9, { ...fresh, reply }), [issue(9)], now)).toBeNull();
  });

  it("says Done as I did it", () => {
    expect(answerLabel("Done")).toBe("I did it");
    expect(answerLabel("Approve")).toBe("Approve");
  });
});

describe("the ask's text", () => {
  const message = "Hi Abdullah, the invoice for October is attached. Could you confirm the amount before Friday?";

  it("cuts the draft after its label line, keeping what comes after", () => {
    const text = splitAsk(`Abdullah asked about the invoice.\nDraft reply to Abdullah:\n"${message}"\nSend it if it reads right.`);
    expect(text).toEqual({
      summary: "Abdullah asked about the invoice.",
      draftLabel: "Draft reply to Abdullah",
      draft: message,
      after: "Send it if it reads right.",
    });
  });

  it("takes a quote that opens a line as the draft, and leaves a short quoted phrase in the summary", () => {
    expect(splitAsk(`They wrote back.\n“${message}”`)).toMatchObject({ summary: "They wrote back.", draft: message });
    expect(splitAsk('Should I call it "done"?')).toMatchObject({ summary: 'Should I call it "done"?', draft: null });
  });

  it("uses the draft field when the server sends one", () => {
    const decision: Decision = { question: "Send this?", options: ["Send it"], draft: message };
    expect(askText(decision)).toEqual({ summary: "Send this?", draftLabel: null, draft: message, after: "" });
  });

  it("copies the draft only for an answer that sends it", () => {
    const decision: Decision = { question: "Send this?", options: ["Send it", "Leave it"], draft: message };
    expect(draftToCopy("Send it", decision)).toBe(message);
    expect(draftToCopy("Leave it", decision)).toBeNull();
    expect(draftToCopy("Send it", null)).toBeNull();
  });
});

describe("the one needs-you number", () => {
  const asks = [row(1, { decideBy: "2026-11-24" }), row(2, { decideBy: "2026-11-25" }), row(3, { decideBy: "2027-03-01" })];
  const issues = [issue(1), issue(2), issue(3)];

  it("is the server's count when it sends one, with its later and its parts", () => {
    const s = { ...state(asks, issues), needs: { total: 51, tasks: 43, sessions: 2, approvals: 6, later: 8 } } as OpenSecondState;
    const needs = needsSummary(s, new Set(), now);
    expect(needs).toEqual({ total: 51, later: 8, parts: { tasks: 43, subtasks: 0, sessions: 2, approvals: 6 } });
    expect(subtasksNote(needs)).toBeNull();
    expect(needsLineText(needs)).toBe("51 need you · 8 later");
    expect(needsPartsText(needs)).toBe("43 tasks · 2 sessions · 6 approvals");
  });

  it("says how many of the asks are on subtasks, shown inside their parent", () => {
    const s = {
      ...state(asks, issues),
      needs: { total: 50, tasks: 43, subtasks: 7, sessions: 1, approvals: 6, later: 0 },
    } as OpenSecondState;
    expect(subtasksNote(needsSummary(s, new Set(), now))).toBe("+7 in subtasks");
    expect(subtasksNote({ total: 2, later: 0, parts: null })).toBeNull();
  });

  it("less the asks just answered here, until the server's next state", () => {
    const s = { ...state(asks, issues), needs: { total: 51, tasks: 43, sessions: 2, approvals: 6, later: 8 } } as OpenSecondState;
    expect(needsSummary(s, new Set([1]), now).total).toBe(50);
    // An ask for later answered: the total didn't count it.
    expect(needsSummary(s, new Set([3]), now).total).toBe(51);
  });

  it("falls back to the page's own count on an older server", () => {
    const s = state(asks, issues);
    const needs = needsSummary(s, new Set(), now);
    expect(needs).toEqual({ total: needsCount(s, new Set(), now), later: 1, parts: null });
    expect(needs.total).toBe(2);
    expect(needsLineText(needs)).toBe("2 need you · 1 later");
    expect(needsPartsText(needs)).toBeNull();
  });

  it("says one, and nothing at all when nothing waits", () => {
    expect(needsLineText({ total: 1, later: 0, parts: null })).toBe("1 needs you");
    expect(needsLineText({ total: 0, later: 0, parts: null })).toBeNull();
    expect(needsPartsText({ total: 1, later: 0, parts: { tasks: 0, subtasks: 0, sessions: 1, approvals: 0 } })).toBe("1 session");
  });
});

function approval(id: number, fields: Partial<Approval> = {}): Approval {
  return {
    id,
    agent: "main",
    kind: "send",
    target: "team-channel",
    summary: "Send release update",
    payloadHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    approver: "owner",
    waitsOnOwner: true,
    state: "pending",
    createdAt: "2026-11-24T09:00:00Z",
    ...fields,
  };
}

describe("4 typed decision gates, 3 risk tiers, and decision weights", () => {
  it("classifies rows and approvals into Approve, Choose, Take Over, and Verify gates", () => {
    expect(gateOfRow(row(1, { need: "approve", action: "Send reply", draft: true }))).toBe("approve");
    expect(gateOfRow(row(2, { need: "choose", action: "Pick icon" }))).toBe("choose");
    expect(gateOfRow(row(3, { need: "do", action: "Complete 2FA sign-in" }))).toBe("handoff");
    expect(gateOfRow(row(4, { need: "approve", action: "Review release notes before publishing" }))).toBe("verify");
    expect(
      gateOfRow(
        row(5, {
          need: "do",
          reply: {
            id: 9,
            kind: "x_reply",
            name: "x",
            url: "",
            at: "",
            x: { post_url: "", post_id: "1", author: null, author_name: null, posted_at: null, post_text: null, replies: [], check: null },
          },
        }),
      ),
    ).toBe("handoff");

    expect(gateOfApproval(approval(1, { kind: "send" }))).toBe("approve");
    expect(gateOfApproval(approval(2, { kind: "post" }))).toBe("verify");
    expect(gateOfApproval(approval(3, { kind: "deploy" }))).toBe("verify");
    expect(gateOfApproval(approval(4, { kind: "merge" }))).toBe("verify");
    expect(gateMeta("handoff").short).toBe("Take Over");
  });

  it("assigns Tier 3 to fixed-core, paid, destructive, or credential actions and Tier 2 otherwise", () => {
    expect(riskTierOfRow(row(1, { need: "approve", action: "Provision EU server (€4.59/mo)" }), null, "approve")).toBe(3);
    expect(riskTierOfRow(row(2, { need: "approve", action: "Delete production database snapshot" }), null, "approve")).toBe(3);
    expect(riskTierOfRow(row(3, { need: "approve", action: "Rotate API key for staging" }), null, "approve")).toBe(3);
    expect(riskTierOfRow(row(4, { need: "do", action: "Complete 2FA sign-in on host" }), null, "handoff")).toBe(2);
    expect(riskTierOfRow(row(5, { need: "approve", action: "Send confirmation reply", draft: true }), null, "approve")).toBe(2);
    expect(riskTierOfRow(row(6, { need: "approve", action: "Review v0.1.0 release notes before publishing" }), null, "verify")).toBe(2);

    expect(riskTierOfApproval(approval(1, { kind: "payment", amountCents: 459, amountCurrency: "EUR" }))).toBe(3);
    expect(riskTierOfApproval(approval(2, { kind: "account_security" }))).toBe(3);
    expect(riskTierOfApproval(approval(3, { kind: "send", amountCents: 1200 }))).toBe(3);
    expect(riskTierOfApproval(approval(4, { kind: "post", summary: "Publish weekly changelog" }))).toBe(2);
  });

  it("maps gate and tier into Decision Weight segments", () => {
    expect(weightOfItem("approve", 2)).toBe("quick");
    expect(weightOfItem("verify", 2)).toBe("quick");
    expect(weightOfItem("choose", 2)).toBe("choices");
    expect(weightOfItem("handoff", 2)).toBe("only-you");
    expect(weightOfItem("approve", 3)).toBe("only-you");
  });
});

describe("active-only project pills, project-blocked ordering, and Focus Mode helpers", () => {
  const projects = [
    { id: 1, name: "OpenSecond", priority: 1, kind: "deliverable", hard: false, status: "active", open: 3, doneWeek: 0, hoursLeft: 0 },
    { id: 2, name: "Launch", priority: 2, kind: "deliverable", hard: false, status: "active", open: 2, doneWeek: 0, hoursLeft: 0 },
    { id: 3, name: "Empty Project", priority: 3, kind: "deliverable", hard: false, status: "active", open: 0, doneWeek: 0, hoursLeft: 0 },
    { id: 4, name: "Client Ops", priority: 4, kind: "deliverable", hard: false, status: "active", open: 1, doneWeek: 0, hoursLeft: 0 },
  ] as Project[];

  const issues = [
    issue(10, {
      pid: 1,
      action: "Complete 2FA login",
      live: { state: "waiting", alarm: false, run: { machine: "m1", thread: "t1", worker: true } },
    }),
    issue(11, { pid: 1, status: "working", live: { state: "held", alarm: false, by: 10 } }),
    issue(12, { pid: 1, action: "Provision CX22 (€4.59/mo)", decideBy: "2026-11-24" }),
    issue(20, {
      pid: 2,
      action: "Pick app icon",
      need: "choose",
      decideBy: "2026-11-25",
      decision: { question: "Pick icon", options: ["Hearth", "Mono"], recommend: 0 },
    } as unknown as Partial<Issue>),
    issue(21, { pid: 2, action: "Approve email reply", decideBy: "2026-11-26" }),
    issue(40, { pid: 4, action: "Verify Q1 checklist", decideBy: "2026-11-26" }),
    issue(99, { pid: 3, action: "Future item", decideBy: "2027-04-01" }),
  ];

  const rows = [
    row(10, {
      pid: 1,
      need: "do",
      action: "Complete 2FA login",
      decideBy: "2026-11-24",
      live: { state: "waiting", alarm: false, run: { machine: "m1", thread: "t1", worker: true } },
    }),
    row(12, { pid: 1, need: "approve", action: "Provision CX22 (€4.59/mo)", decideBy: "2026-11-24" }),
    row(20, { pid: 2, need: "choose", action: "Pick app icon", decideBy: "2026-11-25" }),
    row(21, { pid: 2, need: "approve", action: "Approve email reply", decideBy: "2026-11-26" }),
    row(40, { pid: 4, need: "approve", action: "Verify Q1 checklist", decideBy: "2026-11-26" }),
    row(99, { pid: 3, need: "approve", action: "Future item", decideBy: "2027-04-01" }),
  ];

  const fullState = {
    projects,
    issues,
    working: rows,
    approvals: [approval(1, { kind: "payment", amountCents: 459, task: 12 })],
  } as OpenSecondState;

  it("matches needsCount exactly with buildNeedsItems active length", () => {
    const built = buildNeedsItems(fullState, new Set(), now);
    expect(built.active.length).toBe(needsCount(fullState, new Set(), now));
    expect(built.later.map((it) => it.keyLabel)).toEqual([taskKey(99)]);
  });

  it("renders active-only project pills, excluding 0-ask and Later-only projects and updating live when gone changes", () => {
    const built = buildNeedsItems(fullState, new Set(), now);
    const pills = activeProjectPills(built.active, "all");
    expect(pills.map((p) => [p.name, p.count, p.blockingCount, p.todayCount])).toEqual([
      ["OpenSecond", 3, 2, 3],
      ["Launch", 2, 0, 0],
      ["Client Ops", 1, 0, 0],
    ]);
    expect(pills.some((p) => p.name === "Empty Project")).toBe(false);

    // Resolving Client Ops task 40 removes Client Ops pill immediately.
    const afterClient = buildNeedsItems(fullState, new Set([40]), now);
    expect(activeProjectPills(afterClient.active, "all").map((p) => p.name)).toEqual(["OpenSecond", "Launch"]);
  });

  it("orders deck items by project or by time, respects skippedKeys in All scope, and counts active filters", () => {
    const built = buildNeedsItems(fullState, new Set(), now);
    const allView = projectBlockedView(built.active, built.later, {
      selectedProject: "all",
      focusedProject: null,
      weightFilter: "all",
      skippedKeys: ["task:t10"],
    });
    expect(allView.visibleActive.at(-1)?.itemKey).toBe("task:t10");

    const byTime = deckOrderedItems(allView, "when", ["task:t10"]);
    expect(byTime.at(-1)?.itemKey).toBe("task:t10");
    expect(byTime[0]?.when).toBe("today");

    expect(countActiveFilters("all", "project")).toBe(0);
    expect(countActiveFilters("quick", "project")).toBe(1);
    expect(countActiveFilters("all", "when")).toBe(1);
    expect(countActiveFilters("choices", "when")).toBe(2);
  });

  it("orders active asks with Blocking now first, then remaining items grouped cleanly by project", () => {
    const built = buildNeedsItems(fullState, new Set(), now);
    expect(isBlockingRow(rows[0]!, issues, now)).toBe(true);
    expect(isBlockingApproval(fullState.approvals![0]!, issues, now)).toBe(true);

    const view = projectBlockedView(built.active, built.later, {
      selectedProject: "all",
      focusedProject: null,
      weightFilter: "all",
    });
    expect(view.blockingNow).toHaveLength(2);
    expect(view.projectBlocks.map((b) => [b.name, b.rows.length, b.blockingCount])).toEqual([
      ["OpenSecond", 1, 2],
      ["Launch", 2, 0],
      ["Client Ops", 1, 0],
    ]);
    expect(view.visibleLater).toHaveLength(1);
  });

  it("filters by Decision Weight across active items and project blocks", () => {
    const built = buildNeedsItems(fullState, new Set(), now);
    const choicesOnly = projectBlockedView(built.active, built.later, {
      selectedProject: "all",
      focusedProject: null,
      weightFilter: "choices",
    });
    expect(choicesOnly.visibleActive.map((it) => it.keyLabel)).toEqual([taskKey(20)]);

    const onlyYou = projectBlockedView(built.active, built.later, {
      selectedProject: "all",
      focusedProject: null,
      weightFilter: "only-you",
    });
    expect(onlyYou.visibleActive.every((it) => it.weight === "only-you")).toBe(true);
    expect(onlyYou.visibleActive.map((it) => it.tier)).toContain(3);
  });

  it("computes parked projects summary, next project suggestion, consequence preview, and evidence", () => {
    const built = buildNeedsItems(fullState, new Set(), now);
    const parked = parkedProjectsSummary(built.active, "1");
    expect(parked.projectCount).toBe(2);
    expect(parked.itemCount).toBe(3);
    expect(nextProjectAfter(built.active, "1")?.name).toBe("Launch");

    const choiceItem = built.active.find((it) => it.gate === "choose")!;
    expect(consequencePreview(choiceItem, 0, "Nova")).toMatchObject({ primary: 'Sends "Hearth" to Nova' });
    const appItem = built.active.find((it) => it.kind === "approval")!;
    expect(consequencePreview(appItem, 0, "Nova")?.note).toContain("1.2s hold required");
    expect(evidenceDetails(appItem).some((sec) => sec.title === "Record")).toBe(true);
  });

  it("populates week/month counts and earliest timestamps on activeProjectPills", () => {
    const timedProjects = [
      { id: 1, name: "Garden", priority: 1, kind: "deliverable", hard: false, status: "active", open: 3, doneWeek: 0, hoursLeft: 0 },
      { id: 2, name: "Studio", priority: 2, kind: "deliverable", hard: false, status: "active", open: 2, doneWeek: 0, hoursLeft: 0 },
    ] as Project[];
    const timedRows = [
      row(1, {
        pid: 1,
        decideBy: "2026-11-26",
        asked: "2026-11-24T08:00:00Z",
        live: { state: "waiting", alarm: false, run: { machine: "m1", thread: "t1", worker: true } },
      }),
      row(2, {
        pid: 1,
        decideBy: "2026-11-26",
        asked: "2026-11-24T05:00:00Z",
        live: { state: "waiting", alarm: false, run: { machine: "m1", thread: "t2", worker: true } },
      }),
      row(3, { pid: 2, decideBy: "2026-12-10", asked: "2026-11-23T12:00:00Z" }),
      row(4, { pid: 2, decideBy: "2026-11-27", asked: "2026-11-24T09:00:00Z" }),
    ];
    const built = buildNeedsItems(
      state(timedRows, [issue(1, { pid: 1 }), issue(2, { pid: 1 }), issue(3, { pid: 2 }), issue(4, { pid: 2 })]),
      new Set(),
      now,
    );
    const withProj = buildNeedsItems({ ...state(timedRows, []), projects: timedProjects } as OpenSecondState, new Set(), now);
    expect(built.active).toHaveLength(4);
    const pills = activeProjectPills(withProj.active, "all");
    expect(pills.find((p) => p.name === "Garden")).toMatchObject({
      count: 2,
      blockingCount: 2,
      todayCount: 0,
      weekCount: 2,
      monthCount: 0,
      oldestAskedAt: "2026-11-24T05:00:00Z",
      oldestBlockingAskedAt: "2026-11-24T05:00:00Z",
    });
    expect(pills.find((p) => p.name === "Studio")).toMatchObject({
      count: 2,
      blockingCount: 0,
      todayCount: 0,
      weekCount: 1,
      monthCount: 1,
      oldestAskedAt: "2026-11-23T12:00:00Z",
      oldestBlockingAskedAt: null,
    });
  });

  it("partitions picker groups by blocking pressure, computes urgency bars, and formats non-redundant timing hints", () => {
    const grouped = projectPickerGroups([
      {
        key: "3",
        name: "Ops",
        count: 9,
        blockingCount: 1,
        todayCount: 0,
        weekCount: 9,
        oldestBlockingAskedAt: new Date(now.getTime() - 5 * 3_600_000).toISOString(),
        hasBlocking: true,
        hasToday: false,
        priority: 3,
      },
      {
        key: "5",
        name: "Health",
        count: 1,
        blockingCount: 0,
        todayCount: 0,
        weekCount: 1,
        hasBlocking: false,
        hasToday: false,
        priority: 5,
      },
      { key: "other", name: "Other", count: 12, blockingCount: 2, todayCount: 3, hasBlocking: true, hasToday: true, priority: 99 },
      { key: "4", name: "Home", count: 1, blockingCount: 0, todayCount: 1, hasBlocking: false, hasToday: true, priority: 4 },
      { key: "1", name: "Garden", count: 20, blockingCount: 6, todayCount: 7, hasBlocking: true, hasToday: true, priority: 1 },
      { key: "2", name: "Studio", count: 1, blockingCount: 1, todayCount: 1, hasBlocking: true, hasToday: true, priority: 2 },
    ]);

    expect(grouped.blocking.map((p) => p.name)).toEqual(["Garden", "Other", "Studio", "Ops"]);
    expect(grouped.quiet.map((p) => p.name)).toEqual(["Home", "Health"]);
    expect(grouped.maxBlockingCount).toBe(6);

    expect(projectPickerGroups([]).maxBlockingCount).toBe(0);

    expect(urgencyBarPercent(0, 6)).toBe(0);
    expect(urgencyBarPercent(2, 0)).toBe(0);
    expect(urgencyBarPercent(6, 6)).toBe(100);
    expect(urgencyBarPercent(2, 6)).toBe(33);
    expect(urgencyBarPercent(1, 6)).toBe(17);
    expect(urgencyBarPercent(1, 50)).toBe(10);

    expect(projectTimingHint(grouped.blocking[0]!, now)).toBe("7 today");
    expect(projectTimingHint(grouped.blocking[3]!, now)).toBe("Waiting 5h");
    expect(
      projectTimingHint(
        {
          key: "6",
          name: "Atlas",
          count: 2,
          blockingCount: 1,
          todayCount: 0,
          oldestBlockingAskedAt: new Date(now.getTime() - 15 * 60_000).toISOString(),
          hasBlocking: true,
          hasToday: false,
          priority: 1,
        },
        now,
      ),
    ).toBe("Waiting 15m");
    expect(
      projectTimingHint(
        {
          key: "7",
          name: "Cedar",
          count: 2,
          blockingCount: 1,
          todayCount: 0,
          oldestBlockingAskedAt: new Date(now.getTime() - 30_000).toISOString(),
          hasBlocking: true,
          hasToday: false,
          priority: 1,
        },
        now,
      ),
    ).toBe("Waiting now");
    expect(
      projectTimingHint(
        {
          key: "8",
          name: "Harbor",
          count: 2,
          blockingCount: 1,
          todayCount: 0,
          oldestBlockingAskedAt: new Date(now.getTime() - 3 * 86_400_000).toISOString(),
          hasBlocking: true,
          hasToday: false,
          priority: 1,
        },
        now,
      ),
    ).toBe("Waiting 3d");
    expect(projectTimingHint(grouped.quiet[1]!, now)).toBe("1 this week");
    expect(
      projectTimingHint(
        {
          key: "9",
          name: "Archive",
          count: 3,
          blockingCount: 0,
          todayCount: 0,
          weekCount: 0,
          monthCount: 3,
          hasBlocking: false,
          hasToday: false,
          priority: 9,
        },
        now,
      ),
    ).toBe("3 this month");
    expect(
      projectTimingHint(
        { key: "10", name: "Minimal", count: 4, blockingCount: 0, todayCount: 0, hasBlocking: false, hasToday: false, priority: 10 },
        now,
      ),
    ).toBe("4 this week");
  });
});

import { describe, expect, it } from "vitest";
import type { EmberhutState, FacetCounts, ParsedFilter, TaskFilter, TaskView } from "@/api";
import {
  allPick,
  describeFilter,
  filterLabels,
  filterPills,
  isChanged,
  isEmptyFilter,
  isNarrowed,
  keepPick,
  listLine,
  offerFilter,
  pickView,
  pillRow,
  sameFilter,
  sortLabel,
  sourceNote,
  stripViews,
  suggestedName,
  toggleValue,
  unpinnedViews,
  viewLine,
  withoutPill,
  withValues,
} from "./filters";

const filter = (facets: TaskFilter["facets"], text = ""): TaskFilter => ({ text, facets });

function view(id: string, fields: Partial<TaskView> = {}): TaskView {
  return { id, name: id, builtin: false, pinned: true, position: 0, filter: filter([]), sort: null, count: 0, ...fields };
}

const served: FacetCounts[] = [
  {
    facet: "project",
    label: "Project",
    values: [
      { value: "7", label: "Website", count: 4 },
      { value: "none", label: "No project", count: 2 },
    ],
  },
  { facet: "hut", label: "Hut", values: [{ value: "pc", label: "PC", count: 3 }] },
];

const known = { projects: [], goals: [{ id: 3, title: "Ship 1.0", why: "", rank: 1 }], areas: [] } as unknown as EmberhutState;
const labels = filterLabels(served, [], known);

describe("a filter's picks", () => {
  it("sets, toggles and drops a facet's values, keeping the facets' order", () => {
    let f = withValues(filter([]), "state", ["blocked"]);
    f = withValues(f, "deadline", ["overdue", "week"]);
    f = toggleValue(f, "state", "running");
    expect(f.facets).toEqual([
      { facet: "state", values: ["blocked", "running"] },
      { facet: "deadline", values: ["overdue", "week"] },
    ]);
    f = toggleValue(toggleValue(f, "state", "blocked"), "state", "running");
    expect(f.facets).toEqual([{ facet: "deadline", values: ["overdue", "week"] }]);
    expect(isEmptyFilter(withValues(f, "deadline", []))).toBe(true);
    expect(isEmptyFilter(filter([], "  "))).toBe(true);
    expect(isEmptyFilter(filter([], "sign-in"))).toBe(false);
  });

  it("is the same filter whatever the values' order", () => {
    const a = filter([
      { facet: "state", values: ["blocked", "running"] },
      { facet: "hut", values: ["pc"] },
    ]);
    const b = filter([
      { facet: "hut", values: ["pc"] },
      { facet: "state", values: ["running", "blocked"] },
    ]);
    expect(sameFilter(a, b)).toBe(true);
    expect(sameFilter(a, { ...b, text: "x" })).toBe(false);
    expect(sameFilter(a, withValues(b, "hut", ["mac"]))).toBe(false);
  });
});

describe("the pills under the views strip", () => {
  const f = filter(
    [
      { facet: "project", values: ["7"] },
      { facet: "state", values: ["blocked"] },
      { facet: "deadline", values: ["overdue", "week"] },
    ],
    "sign-in",
  );

  it("are a pill per facet, named by the server's counts, then known words, the words searched last", () => {
    expect(filterPills(f, labels).map((p) => `${p.name}: ${p.values}`)).toEqual([
      "Project: Website",
      "State: Blocked",
      "Deadline: Overdue, Due this week",
      "Text: sign-in",
    ]);
    expect(labels.value("goal", "3")).toBe("Ship 1.0");
    expect(labels.value("fresh", "quiet:6")).toBe("Quiet 6h+");
    expect(labels.value("mood", "calm")).toBe("calm");
    expect(labels.facet("hard")).toBe("Deadline kind");
  });

  it("each takes its own part off: a facet, or the words", () => {
    const pills = filterPills(f, labels);
    expect(withoutPill(f, pills[1]!).facets.map((p) => p.facet)).toEqual(["project", "deadline"]);
    expect(withoutPill(f, pills[3]!).text).toBe("");
  });

  it("fold into a count past two, until unfolded", () => {
    const pills = filterPills(f, labels);
    expect(pillRow(pills, false)).toEqual({ shown: [], folded: 4 });
    expect(pillRow(pills, true).shown).toHaveLength(4);
    expect(pillRow(pills.slice(0, 2), false)).toEqual({ shown: pills.slice(0, 2), folded: null });
  });

  it("say what the filter keeps, and name a view to save", () => {
    expect(describeFilter(f, "deadline", labels)).toBe(
      "Shows tasks with project Website; state Blocked; deadline Overdue or Due this week; “sign-in” in the text, sorted by deadline.",
    );
    expect(describeFilter(filter([]), null, labels)).toBe("Shows every open task.");
    expect(suggestedName(f, labels)).toBe("Website, Blocked, Overdue");
    expect(sortLabel(null)).toBe("Sort");
    expect(sortLabel("updated")).toBe("Last update");
    expect(listLine(6, "updated")).toBe("6 tasks · by last update");
    expect(listLine(1, null)).toBe("1 task · in the board's order");
  });
});

describe("the views strip and the view picked", () => {
  const builtins = [view("needs-today", { builtin: true, name: "Needs you today" }), view("stuck", { builtin: true, name: "Stuck" })];
  const saved = [view("12", { position: 2 }), view("11", { position: 1 }), view("13", { pinned: false })];

  it("is All, then the built-in views in the server's order, then the pinned saved ones by place", () => {
    expect(stripViews([...builtins, ...saved]).map((v) => v.id)).toEqual(["needs-today", "stuck", "11", "12"]);
    expect(unpinnedViews([...builtins, ...saved]).map((v) => v.id)).toEqual(["13"]);
  });

  it("takes a view's filter and order; All clears both", () => {
    const stuck = view("stuck", { builtin: true, filter: filter([{ facet: "fresh", values: ["stuck"] }]), sort: "updated" });
    const pick = pickView(stuck);
    expect(pick).toEqual({ view: "stuck", filter: stuck.filter, sort: "updated" });
    expect(isNarrowed(pick)).toBe(true);
    expect(pickView(null)).toEqual(allPick);
    expect(isNarrowed(allPick)).toBe(false);
    expect(isNarrowed({ ...allPick, sort: "deadline" })).toBe(true);
  });

  it("knows when its filter or order was changed here", () => {
    const stuck = view("stuck", { builtin: true, filter: filter([{ facet: "fresh", values: ["stuck"] }]), sort: "updated" });
    const pick = pickView(stuck);
    expect(isChanged(pick, [stuck])).toBe(false);
    expect(isChanged({ ...pick, filter: withValues(pick.filter, "hut", ["pc"]) }, [stuck])).toBe(true);
    expect(isChanged({ ...pick, sort: "deadline" }, [stuck])).toBe(true);
    expect(isChanged(allPick, [stuck])).toBe(false);
  });

  it("falls back to All with the same filter when its view is dropped on another device", () => {
    const pick = pickView(view("12", { filter: filter([{ facet: "hut", values: ["pc"] }]) }));
    expect(keepPick(pick, saved)).toBe(pick);
    expect(keepPick(pick, builtins)).toEqual({ ...pick, view: null });
  });

  it("has a line under the title: a built-in view's own words, a saved one's sentence", () => {
    expect(viewLine(view("stuck", { builtin: true }), labels)).toBe("Blocked, or a live run quiet 6 hours or more.");
    expect(viewLine(view("12", { filter: filter([{ facet: "hut", values: ["pc"] }]) }), labels)).toBe("Shows tasks with hut PC.");
  });
});

describe("a typed filter's offer", () => {
  const parsed: ParsedFilter = {
    filter: filter(
      [
        { facet: "project", values: ["7"] },
        { facet: "state", values: ["blocked"] },
        { facet: "deadline", values: ["overdue", "today", "week"] },
      ],
      "sign-in",
    ),
    chips: [
      { facet: "project", values: ["7"], label: "Website", from: "website" },
      { facet: "state", values: ["blocked"], label: "Blocked", from: "blocked" },
      { facet: "deadline", values: ["overdue", "today", "week"], label: "Due this week", from: "this week" },
    ],
    rest: "sign-in",
    source: "keywords",
    unsure: [],
  };

  it("applies its chips and leaves the other words as a text search", () => {
    expect(sameFilter(offerFilter(parsed, new Set()), parsed.filter)).toBe(true);
  });

  it("leaves out a chip taken off", () => {
    const f = offerFilter(parsed, new Set([1]));
    expect(f.facets.map((p) => p.facet)).toEqual(["project", "deadline"]);
    expect(f.text).toBe("sign-in");
  });

  it("merges two chips of one facet", () => {
    const two: ParsedFilter = {
      ...parsed,
      chips: [
        { facet: "state", values: ["blocked"], label: "Blocked", from: "blocked" },
        { facet: "state", values: ["running", "blocked"], label: "Running", from: "running" },
      ],
    };
    expect(offerFilter(two, new Set()).facets).toEqual([{ facet: "state", values: ["blocked", "running"] }]);
  });

  it("says who read the words", () => {
    expect(sourceNote({ ...parsed, source: "model" }, false)).toBe("read by ember");
    expect(sourceNote(parsed, true)).toBe("keywords · ember is reading");
    expect(sourceNote(parsed, false)).toBe("keywords only");
  });
});

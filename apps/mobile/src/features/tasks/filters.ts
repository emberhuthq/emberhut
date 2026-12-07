import type { EmberhutState, Facet, FacetCounts, FacetPick, ParsedChip, ParsedFilter, TaskFilter, TaskSort, TaskView } from "@/api";

// The Tasks list's filters, views and sort as the phone shows them: the views strip, the pills under it, the filter
// sheet's picks, the Save sheet's sentence and a typed filter's offer. The counts are the server's (POST /api/tasks/query);
// nothing here counts tasks.

export const emptyFilter: TaskFilter = { text: "", facets: [] };

/** Whether it narrows nothing. */
export const isEmptyFilter = (filter: TaskFilter): boolean =>
  filter.text.trim() === "" && filter.facets.every((p) => p.values.length === 0);

/** The values picked for `facet`; empty when it isn't picked. */
export const valuesOf = (filter: TaskFilter, facet: Facet): string[] => filter.facets.find((p) => p.facet === facet)?.values ?? [];

/** The filter with `facet` set to `values`: in its place when it was picked, last when it is new, left out when empty. */
export function withValues(filter: TaskFilter, facet: Facet, values: readonly string[]): TaskFilter {
  const at = filter.facets.findIndex((p) => p.facet === facet);
  const pick: FacetPick = { facet, values: [...values] };
  const facets = at < 0 ? [...filter.facets, pick] : filter.facets.map((p, i) => (i === at ? pick : p));
  return { ...filter, facets: facets.filter((p) => p.values.length > 0) };
}

/** A value picked, or taken off when it was. */
export function toggleValue(filter: TaskFilter, facet: Facet, value: string): TaskFilter {
  const values = valuesOf(filter, facet);
  return withValues(filter, facet, values.includes(value) ? values.filter((v) => v !== value) : [...values, value]);
}

/** The same filter: the same words and, facet by facet, the same values in any order. */
export function sameFilter(a: TaskFilter, b: TaskFilter): boolean {
  if (a.text.trim() !== b.text.trim()) return false;
  const picked = (f: TaskFilter) => f.facets.filter((p) => p.values.length > 0);
  const pa = picked(a);
  const pb = picked(b);
  if (pa.length !== pb.length) return false;
  return pa.every((p) => {
    const other = valuesOf(b, p.facet);
    return other.length === p.values.length && p.values.every((v) => other.includes(v));
  });
}

/** How the list can be sorted, as the Sort button and the sheet name each order. */
export const SORTS: readonly { value: TaskSort; label: string; sentence: string }[] = [
  { value: "board", label: "Board", sentence: "in the board's order" },
  { value: "deadline", label: "Deadline", sentence: "by deadline" },
  { value: "updated", label: "Update", sentence: "by last update" },
  { value: "priority", label: "Priority", sentence: "by priority" },
  { value: "project", label: "Project", sentence: "by project" },
];

/** The Sort button's words: "Deadline", "Last update"; "Sort" for the board's own order. */
export function sortLabel(sort: TaskSort | null | undefined): string {
  if (!sort || sort === "board") return "Sort";
  if (sort === "updated") return "Last update";
  return SORTS.find((s) => s.value === sort)?.label ?? sort;
}

/** The line over a filtered list: "6 tasks · by last update", "1 task · in the board's order". */
export function listLine(total: number, sort: TaskSort | null | undefined): string {
  const order = isBoardSort(sort) ? "in the board's order" : (SORTS.find((s) => s.value === sort)?.sentence ?? `by ${sort}`);
  return `${total} ${total === 1 ? "task" : "tasks"} · ${order}`;
}

/** The board's own order (no order picked). */
export const isBoardSort = (sort: TaskSort | null | undefined): boolean => !sort || sort === "board";

const facetNames: Record<string, string> = {
  state: "State",
  project: "Project",
  area: "Area",
  owner: "Owner",
  deadline: "Deadline",
  hard: "Deadline kind",
  decide: "Decide by",
  goal: "Goal",
  hut: "Device",
  fresh: "Freshness",
  plan: "Plan",
  size: "Size",
  priority: "Priority",
  link: "Linked to",
};

const words: Record<string, Record<string, string>> = {
  state: {
    needs_you: "Needs you",
    blocked: "Blocked",
    running: "Running",
    waiting_others: "Waiting on others",
    idle: "Idle",
    not_started: "Not started",
    done: "Done",
    archived: "Archived",
  },
  owner: { mine: "Mine", ember: "Ember's" },
  deadline: {
    overdue: "Overdue",
    today: "Due today",
    week: "Due this week",
    month: "Due this month",
    later: "Due later",
    none: "No deadline",
  },
  hard: { hard: "Hard deadline", soft: "Soft deadline" },
  decide: { today: "Decide today", week: "Decide this week", month: "Decide this month", later: "Decide later" },
  fresh: { today: "Moved today", week: "Moved this week", stale: "No live run", stuck: "Stuck" },
  plan: { has: "Has a plan", none: "No plan" },
  size: { none: "Not sized" },
  priority: { "1": "Urgent", "2": "High", "3": "Medium", "4": "Low", "0": "No priority" },
  link: { pr: "Pull request", ticket: "Ticket", chat: "Chat", thread: "Coding thread", none: "Not linked" },
  project: { none: "No project" },
  area: { none: "No area" },
  goal: { none: "No goal" },
  hut: { none: "No device" },
};

/** Words for facets and values, from the server's answers first (they name projects and huts), then known words. */
export interface FilterLabels {
  facet: (facet: Facet) => string;
  value: (facet: Facet, value: string) => string;
}

/**
 * The labels the pills, the sheet and the sentences use: what the server's last counts and the last parse called each
 * value, then the known words, then the state's projects, areas and goals by id; the value itself last.
 */
export function filterLabels(
  facets: readonly FacetCounts[] = [],
  chips: readonly ParsedChip[] = [],
  state?: Pick<EmberhutState, "projects" | "goals" | "areas">,
): FilterLabels {
  const served = new Map<string, string>();
  const facetServed = new Map<string, string>();
  for (const f of facets) {
    facetServed.set(f.facet, f.label);
    for (const v of f.values) served.set(`${f.facet}\u0000${v.value}`, v.label);
  }
  for (const c of chips) if (c.values.length === 1) served.set(`${c.facet}\u0000${c.values[0]}`, c.label);
  const named = (facet: Facet, value: string): string | undefined => {
    const id = Number(value);
    if (!Number.isInteger(id)) return undefined;
    if (facet === "project") return state?.projects?.find((p) => p.id === id)?.name;
    if (facet === "goal") return state?.goals?.find((g) => g.id === id)?.title;
    if (facet === "area") return state?.areas?.find((a) => a.id === id)?.name;
    return undefined;
  };
  return {
    facet: (facet) => facetServed.get(facet) ?? facetNames[facet] ?? facet,
    value: (facet, value) => {
      const quiet = /^quiet:(\d+)$/.exec(value);
      return (
        served.get(`${facet}\u0000${value}`) ??
        words[facet]?.[value] ??
        (facet === "fresh" && quiet ? `Quiet ${quiet[1]}h+` : undefined) ??
        (facet === "size" ? `Size ${value}` : undefined) ??
        named(facet, value) ??
        value
      );
    },
  };
}

/** One pill under the views strip: a facet's picks ("State: Blocked"), or the words searched ("Text: sign-in"). */
export interface FilterPill {
  key: string;
  /** The facet it stands for; null for the words. */
  facet: Facet | null;
  name: string;
  values: string;
}

/** The filter's pills, in its order, the words last. */
export function filterPills(filter: TaskFilter, labels: FilterLabels): FilterPill[] {
  const pills: FilterPill[] = filter.facets
    .filter((p) => p.values.length > 0)
    .map((p) => ({
      key: p.facet,
      facet: p.facet,
      name: labels.facet(p.facet),
      values: p.values.map((v) => labels.value(p.facet, v)).join(", "),
    }));
  const text = filter.text.trim();
  return text ? [...pills, { key: "text", facet: null, name: "Text", values: text }] : pills;
}

/** The filter without one pill's part. */
export function withoutPill(filter: TaskFilter, pill: FilterPill): TaskFilter {
  return pill.facet === null ? { ...filter, text: "" } : withValues(filter, pill.facet, []);
}

/** Past this many pills the row folds them into "3 filters ▾ · Clear". */
export const pillsShownMax = 2;

/** The pills the row shows: all of them up to two, or once unfolded; otherwise none and a count to fold them in. */
export function pillRow(pills: readonly FilterPill[], unfolded: boolean): { shown: FilterPill[]; folded: number | null } {
  if (pills.length <= pillsShownMax || unfolded) return { shown: [...pills], folded: null };
  return { shown: [], folded: pills.length };
}

/** "Shows tasks that are Blocked, due Overdue or Due this week, with “sign-in” in their text, sorted by deadline." */
export function describeFilter(filter: TaskFilter, sort: TaskSort | null | undefined, labels: FilterLabels): string {
  const parts = filter.facets
    .filter((p) => p.values.length > 0)
    .map((p) => {
      const values = p.values.map((v) => labels.value(p.facet, v));
      const list = values.length > 1 ? `${values.slice(0, -1).join(", ")} or ${values[values.length - 1]}` : (values[0] ?? "");
      return `${labels.facet(p.facet).toLowerCase()} ${list}`;
    });
  const text = filter.text.trim();
  if (text) parts.push(`“${text}” in the text`);
  const order = isBoardSort(sort) ? "" : `, sorted ${SORTS.find((s) => s.value === sort)?.sentence ?? `by ${sort}`}`;
  if (parts.length === 0) return `Shows every open task${order}.`;
  return `Shows tasks with ${parts.join("; ")}${order}.`;
}

/** A name to start from in the Save sheet: the picks' words, "Website, Blocked, Due this week". */
export function suggestedName(filter: TaskFilter, labels: FilterLabels): string {
  const names = filter.facets.flatMap((p) => p.values.map((v) => labels.value(p.facet, v)));
  const text = filter.text.trim();
  const all = text ? [...names, `“${text}”`] : names;
  const name = all.slice(0, 3).join(", ");
  return name.length > 80 ? name.slice(0, 80) : name;
}

/** One line under the title for a built-in view; a saved one is described by its filter. */
const builtinLines: Record<string, string> = {
  "needs-today": "Asks to decide today, late ones too.",
  running: "A run is going on them now.",
  stuck: "Blocked, or a live run quiet 6 hours or more.",
  "due-week": "Due in the next 6 days, overdue ones too.",
  mine: "Your own tasks.",
  "done-recent": "Finished in the last 7 days.",
};

/** The line under the large title: a built-in view's own words, or the sentence its filter makes. */
export function viewLine(view: TaskView, labels: FilterLabels): string {
  return (view.builtin ? builtinLines[view.id] : undefined) ?? describeFilter(view.filter, view.sort, labels);
}

/** The views strip after All: the built-in views in the server's order, then the pinned saved ones by place. */
export function stripViews(views: readonly TaskView[]): TaskView[] {
  const builtin = views.filter((v) => v.builtin);
  const saved = views
    .filter((v) => !v.builtin && v.pinned)
    .map((v, i) => ({ v, i }))
    .sort((a, b) => a.v.position - b.v.position || a.i - b.i)
    .map(({ v }) => v);
  return [...builtin, ...saved];
}

/** The saved views that aren't pinned: the filter sheet lists them so an unpinned one can still be opened. */
export const unpinnedViews = (views: readonly TaskView[]): TaskView[] => views.filter((v) => !v.builtin && !v.pinned);

/** What the list shows: a view (null: All), its filter and its order, changed by the pills and the sheet. */
export interface ListPick {
  view: string | null;
  filter: TaskFilter;
  sort: TaskSort | null;
}

export const allPick: ListPick = { view: null, filter: emptyFilter, sort: null };

/** A view picked from the strip: its filter and order; All (null) clears both. */
export function pickView(view: TaskView | null): ListPick {
  return view ? { view: view.id, filter: view.filter, sort: view.sort ?? null } : allPick;
}

/** The view the pick started from, once its filter or order was changed here: the title then says it's changed. */
export function isChanged(pick: ListPick, views: readonly TaskView[]): boolean {
  if (pick.view === null) return false;
  const view = views.find((v) => v.id === pick.view);
  if (!view) return false;
  return !sameFilter(view.filter, pick.filter) || (view.sort ?? null) !== (pick.sort ?? null);
}

/**
 * The pick after the views changed (another device saved, renamed or dropped one): a view gone falls back to All with
 * the same filter, so what is on screen stays.
 */
export function keepPick(pick: ListPick, views: readonly TaskView[]): ListPick {
  if (pick.view === null || views.some((v) => v.id === pick.view)) return pick;
  return { ...pick, view: null };
}

/** Whether the list is narrowed at all: then it comes from the server's query rather than the board. */
export const isNarrowed = (pick: ListPick): boolean => !isEmptyFilter(pick.filter) || !isBoardSort(pick.sort);

/**
 * The filter a typed offer applies: its chips (less the ones taken off, by place), merged by facet in their order, and
 * the words no chip took as the text.
 */
export function offerFilter(parsed: ParsedFilter, removed: ReadonlySet<number>): TaskFilter {
  let filter: TaskFilter = { text: parsed.rest.trim(), facets: [] };
  parsed.chips.forEach((chip, i) => {
    if (removed.has(i)) return;
    const values = valuesOf(filter, chip.facet);
    filter = withValues(filter, chip.facet, [...values, ...chip.values.filter((v) => !values.includes(v))]);
  });
  return filter;
}

/** "read by ember" or "keywords only", and while the model still reads: "keywords · ember is reading". */
export function sourceNote(parsed: ParsedFilter, reading: boolean): string {
  if (parsed.source === "model") return "read by ember";
  return reading ? "keywords · ember is reading" : "keywords only";
}

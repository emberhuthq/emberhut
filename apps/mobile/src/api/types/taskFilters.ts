import type { Instant } from "./common";
import type { Issue } from "./tasks";

// Filters, smart views and saved views over the Tasks list, as the server's task_filter module has them.

/** Where a task stands by what is happening on it; every task is in exactly one. A word, so a newer one still reads. */
export type TaskState =
  "needs_you" | "blocked" | "running" | "waiting_others" | "idle" | "not_started" | "done" | "archived" | (string & {});

/** One way to narrow the list; a chip each. A word, so a newer one still reads. */
export type Facet =
  | "state"
  | "project"
  | "area"
  | "owner"
  | "deadline"
  | "hard"
  | "decide"
  | "goal"
  | "hut"
  | "fresh"
  | "plan"
  | "size"
  | "priority"
  | "link"
  | (string & {});

/** One facet's picked values: a task with any one of them matches. */
export interface FacetPick {
  facet: Facet;
  values: string[];
}

/** A filter over the Tasks list: every facet's values match ("and" across facets, "or" within one). Empty: every open task. */
export interface TaskFilter {
  /** A task's key, or words its title or description has. */
  text: string;
  facets: FacetPick[];
}

/** How the list is sorted; `board` is the Tasks list's own order. */
export type TaskSort = "board" | "deadline" | "updated" | "priority" | "project" | (string & {});

/** POST /api/tasks/query's body. */
export interface TaskQueryRequest {
  filter: TaskFilter;
  sort?: TaskSort | null;
  /** At most this many tasks (the server's default 200, at most 500); counts are over every match. */
  limit?: number;
}

/** One value of a facet, as its chip shows it. */
export interface FacetValue {
  value: string;
  label: string;
  /** The tasks the filter keeps with this value picked in place of the facet's picks, the other facets as they are. */
  count: number;
}

export interface FacetCounts {
  facet: Facet;
  label: string;
  /** In the menu's order; a value no task has is left out unless it is picked. */
  values: FacetValue[];
}

/** POST /api/tasks/query's answer: the tasks kept (each with its `section`), how many in all, each value's count. */
export interface TaskQueryAnswer {
  tasks: Issue[];
  total: number;
  facets: FacetCounts[];
}

/** What waits on you, counted once by the server: the tab's badge, the Tasks row and the rooms all read `total`. */
export interface NeedsCount {
  total: number;
  /** Of the total: asks on tasks. */
  tasks: number;
  /** Of `tasks`: asks on subtasks, which the Tasks list shows inside their parent task. Left out by older servers. */
  subtasks?: number | null;
  /** Of the total: asks from sessions with no task. */
  sessions: number;
  /** Of the total: approval requests. */
  approvals: number;
  /** Asks left out of the total: to decide more than a month out, or in a paused project. */
  later: number;
}

/** How typed words were read: by the assistant's model, or by known words only. */
export type ParseSource = "model" | "keywords" | (string & {});

/** One chip a parse proposes, with the words it was read from. */
export interface ParsedChip {
  facet: Facet;
  values: string[];
  /** "Website", "Blocked", "Due this week". */
  label: string;
  /** The words, as typed. */
  from: string;
}

/** POST /api/tasks/parse's answer: a filter to offer, never applied on its own. */
export interface ParsedFilter {
  /** The chips, and the words left over as `text`. */
  filter: TaskFilter;
  chips: ParsedChip[];
  /** The words no chip took: searched as words of a title. */
  rest: string;
  source: ParseSource;
  /** Words that could mean more than one thing, left as words: "garden (a project and a goal)". */
  unsure?: string[] | null;
}

/** A view: a filter and an order with a name, built in or saved. */
export interface TaskView {
  /** needs-today, running, stuck, due-week, mine, done-recent for the built-in ones; a saved one's number, as text. */
  id: string;
  name: string;
  /** Built in: it can't be renamed or deleted. */
  builtin: boolean;
  /** Shown at the top of Tasks. */
  pinned: boolean;
  /** Its place among the pinned ones, lowest first. */
  position: number;
  filter: TaskFilter;
  sort?: TaskSort | null;
  /** How many tasks it keeps now. */
  count: number;
  updated?: Instant | null;
}

/** GET /api/task-views: the built-in views, then the saved ones by place. */
export interface TaskViews {
  views: TaskView[];
}

/** POST /api/task-views's body. */
export interface NewTaskView {
  name: string;
  filter: TaskFilter;
  sort?: TaskSort | null;
  pinned: boolean;
}

/** PATCH /api/task-views/{id}'s body: what changes. */
export interface TaskViewPatch {
  name?: string;
  filter?: TaskFilter;
  sort?: TaskSort | null;
  pinned?: boolean;
  position?: number;
}

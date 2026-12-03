import type { NeedKind, Project, WorkRow } from "@/api/types.ts";
import { todayIsoDay } from "@/features/phase3Data.ts";

export type NeedsWhenBucket = "today" | "week" | "month" | "later";

export interface NeedsWhenGroup {
  key: Exclude<NeedsWhenBucket, "later">;
  label: string;
  rows: WorkRow[];
}

export interface NeedsProjectGroup {
  projectId: number | null;
  name: string;
  rows: WorkRow[];
}

/** Matches GPUI `needs.rs` ask triage ordering: approve -> choose -> do. */
export function kindRank(kind: NeedKind | null | undefined): number {
  switch (kind) {
    case "approve":
      return 0;
    case "choose":
      return 1;
    case "do":
      return 2;
    default:
      return 3;
  }
}

export function dayDiffFromToday(day: string | null | undefined, today = todayIsoDay()): number | null {
  if (!day) return null;
  const a = Date.parse(`${day}T12:00:00Z`);
  const b = Date.parse(`${today}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / 86_400_000);
}

/** Classifies a `WorkRow` into urgency buckets matching GPUI `store/needs.rs`. */
export function classifyNeedWhen(row: Pick<WorkRow, "paused" | "decideBy">, today = todayIsoDay()): NeedsWhenBucket {
  if (row.paused) return "later";
  if (!row.decideBy) return "week";
  const diff = dayDiffFromToday(row.decideBy, today);
  if (diff === null) return "week";
  if (diff <= 0) return "today";
  if (diff <= 7) return "week";
  if (diff <= 30) return "month";
  return "later";
}

export function isRowOverdue(row: Pick<WorkRow, "decideBy">, today = todayIsoDay()): boolean {
  const diff = dayDiffFromToday(row.decideBy, today);
  return diff !== null && diff < 0;
}

const WHEN_ORDER: Record<NeedsWhenBucket, number> = {
  today: 0,
  week: 1,
  month: 2,
  later: 3,
};

const WHEN_LABELS: Record<Exclude<NeedsWhenBucket, "later">, string> = {
  today: "Today & Overdue",
  week: "This Week",
  month: "This Month",
};

/** Sorts needs by urgency, decide-by date (overdue first), answer cost, and recency. */
export function compareNeedsUrgency(a: WorkRow, b: WorkRow, today = todayIsoDay()): number {
  const wa = classifyNeedWhen(a, today);
  const wb = classifyNeedWhen(b, today);
  if (wa !== wb) return WHEN_ORDER[wa] - WHEN_ORDER[wb];

  const oa = isRowOverdue(a, today) ? 0 : 1;
  const ob = isRowOverdue(b, today) ? 0 : 1;
  if (oa !== ob) return oa - ob;

  const da = a.decideBy ?? "9999-12-31";
  const db = b.decideBy ?? "9999-12-31";
  if (da !== db) return da.localeCompare(db);

  const ka = kindRank(a.need);
  const kb = kindRank(b.need);
  if (ka !== kb) return ka - kb;

  const ta = Date.parse(a.asked ?? a.at ?? "") || 0;
  const tb = Date.parse(b.asked ?? b.at ?? "") || 0;
  return tb - ta;
}

/** Sorts asks within an urgency bucket: cheapest-to-answer first, then earliest deadline, then newest asked. */
export function compareWithinBucket(a: WorkRow, b: WorkRow): number {
  const ka = kindRank(a.need);
  const kb = kindRank(b.need);
  if (ka !== kb) return ka - kb;

  const da = a.decideBy ?? "9999-12-31";
  const db = b.decideBy ?? "9999-12-31";
  if (da !== db) return da.localeCompare(db);

  const ta = Date.parse(a.asked ?? a.at ?? "") || 0;
  const tb = Date.parse(b.asked ?? b.at ?? "") || 0;
  return tb - ta;
}

export function groupNeedsByUrgency(rows: readonly WorkRow[], today = todayIsoDay()): { buckets: NeedsWhenGroup[]; later: WorkRow[] } {
  const later: WorkRow[] = [];
  const byBucket: Record<Exclude<NeedsWhenBucket, "later">, WorkRow[]> = {
    today: [],
    week: [],
    month: [],
  };

  for (const row of rows) {
    const bucket = classifyNeedWhen(row, today);
    if (bucket === "later") later.push(row);
    else byBucket[bucket].push(row);
  }

  later.sort((a, b) => compareNeedsUrgency(a, b, today));

  const keys: Array<Exclude<NeedsWhenBucket, "later">> = ["today", "week", "month"];
  const buckets: NeedsWhenGroup[] = [];
  for (const key of keys) {
    const bucketRows = [...byBucket[key]].sort(compareWithinBucket);
    if (bucketRows.length > 0) {
      buckets.push({ key, label: WHEN_LABELS[key], rows: bucketRows });
    }
  }

  return { buckets, later };
}

export function groupNeedsByProject(
  rows: readonly WorkRow[],
  projects: readonly Project[],
  today = todayIsoDay(),
): { groups: NeedsProjectGroup[]; later: WorkRow[] } {
  const later: WorkRow[] = [];
  const active: WorkRow[] = [];

  for (const row of rows) {
    if (classifyNeedWhen(row, today) === "later") later.push(row);
    else active.push(row);
  }

  active.sort((a, b) => compareNeedsUrgency(a, b, today));
  later.sort((a, b) => compareNeedsUrgency(a, b, today));

  const projectById = new Map(projects.map((p) => [p.id, p]));
  const groups: NeedsProjectGroup[] = [];

  for (const row of active) {
    const known = row.pid !== null && row.pid !== undefined ? projectById.get(row.pid) : undefined;
    const projectId = known ? known.id : null;
    const existing = groups.find((g) => g.projectId === projectId);
    if (existing) {
      existing.rows.push(row);
    } else {
      groups.push({
        projectId,
        name: known ? known.name : "Other",
        rows: [row],
      });
    }
  }

  groups.sort((a, b) => {
    if (a.projectId === null && b.projectId !== null) return 1;
    if (a.projectId !== null && b.projectId === null) return -1;
    return 0;
  });

  return { groups, later };
}

import type { Issue, RoomRow, ThreadMeta } from "@/api";
import { mainRoom } from "@/config";

export interface Crumb {
  label: string;
  room?: number;
  task?: number;
}

/**
 * Where a task sits in the conversation tree (ADR 0038): its room, its parent tasks, then the task. The room is the one
 * its thread branched from, else its project's room, else Main.
 */
export function taskCrumbs(
  task: Pick<Issue, "id" | "key" | "parent" | "pid"> & { thread?: ThreadMeta | null },
  issues: readonly Issue[],
  rooms: readonly RoomRow[],
): Crumb[] {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const parents: Issue[] = [];
  for (let id = task.parent ?? null; id != null && id !== task.id && parents.length < 6;) {
    const parent = byId.get(id);
    if (!parent || parents.includes(parent)) break;
    parents.unshift(parent);
    id = parent.parent ?? null;
  }
  const top = parents[0] ?? task;
  const projectRoom = top.pid != null ? rooms.find((r) => r.task == null && r.project === top.pid) : undefined;
  const room: Crumb =
    parents.length === 0 && task.thread
      ? { label: task.thread.parentName, room: task.thread.parent }
      : projectRoom
        ? { label: projectRoom.name, room: projectRoom.id }
        : { label: rooms.find((r) => r.id === mainRoom)?.name ?? "Main", room: mainRoom };
  return [room, ...parents.map((p) => ({ label: p.key, task: p.id })), { label: task.key }];
}

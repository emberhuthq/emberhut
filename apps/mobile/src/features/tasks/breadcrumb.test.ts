import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type Issue, type RoomRow } from "@/api";
import { taskCrumbs } from "./breadcrumb";

const issue = (id: number, fields: Partial<Issue> = {}): Issue => ({
  id,
  key: taskKey(id),
  title: `Task ${id}`,
  owner: ASSISTANT,
  status: "todo",
  priority: 0,
  today: false,
  updated: "",
  ...fields,
});
const room = (id: number, name: string, fields: Partial<RoomRow> = {}): RoomRow =>
  ({ id, name, unread: 0, needs: 0, busy: false, active: true, ...fields }) as RoomRow;

describe("taskCrumbs: Room › Parent › Task", () => {
  const rooms = [room(1, "Main"), room(4, "Desktop app", { project: 7 }), room(90, "thread", { project: 7, task: 10 })];

  it("puts a subtask under its project's room and its parent", () => {
    const parent = issue(10, { pid: 7 });
    const sub = issue(11, { pid: 7, parent: 10 });
    expect(taskCrumbs(sub, [parent, sub], rooms).map((c) => c.label)).toEqual(["Desktop app", taskKey(10), taskKey(11)]);
  });

  it("uses the room a thread branched from, else Main", () => {
    const branched = issue(12);
    const thread = { room: 91, parent: 4, parentName: "Desktop app", task: 12 };
    expect(taskCrumbs({ ...branched, thread }, [branched], rooms)[0]).toEqual({ label: "Desktop app", room: 4 });
    expect(taskCrumbs(branched, [branched], rooms)[0]).toEqual({ label: "Main", room: 1 });
  });
});

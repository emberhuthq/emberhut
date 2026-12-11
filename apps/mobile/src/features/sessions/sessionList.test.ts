import { describe, expect, it } from "vitest";
import { taskKey, type AgentNow, type OpenSecondState, type RunnerSession } from "@/api";
import {
  agentsByTask,
  effortName,
  elapsed,
  modelName,
  groupSessions,
  sessionsByTask,
  sessionModels,
  plainSessionText,
  sessionMeta,
  sessionSummary,
  shortPath,
  shortTitle,
} from "./sessionList";

const session = (id: string, status: string, updatedAt: string, extra: Partial<RunnerSession> = {}): RunnerSession =>
  ({
    id,
    status,
    updatedAt,
    title: `OpenSecond · ${id}`,
    tasks: [],
    direct: false,
    machine: "machine-a",
    place: "Studio",
    project: "",
    room: 1,
    ...extra,
  }) as RunnerSession;
const agent = (id: string, task: number, lead: boolean, viewer: string | null = null): AgentNow =>
  ({
    id,
    task,
    lead,
    viewer,
    key: taskKey(task),
    title: null,
    name: null,
    line: null,
    started: null,
    tokens: null,
    parent: null,
  }) as AgentNow;

describe("groupSessions", () => {
  it("lists each session once, running apart, waiting ones first among the rest", () => {
    const state = {
      mySessions: [session("a", "waiting", "2026-11-24T08:00:00Z"), session("b", "running", "2026-11-24T09:00:00Z")],
      sessions: [
        session("b", "running", "2026-11-24T09:00:00Z"),
        session("c", "completed", "2026-11-24T10:00:00Z"),
        session("d", "queued", "2026-11-24T10:00:00Z"),
      ],
      agentsNow: [agent("lead-5", 5, true, "d")],
    } as unknown as OpenSecondState;
    const g = groupSessions(state);
    expect(g.running.map((s) => s.id)).toEqual(["b"]);
    expect(g.recent.map((s) => s.id)).toEqual(["a", "c"]);
    expect(groupSessions(undefined)).toMatchObject({ agents: [], running: [], recent: [], external: [], hidden: 0 });
  });

  it("narrows every list by the filter and counts what it leaves out", () => {
    const state = {
      mySessions: [session("mine", "running", "2026-11-24T09:00:00Z", { direct: true, machine: "machine-b", accountName: "AWS Bedrock" })],
      sessions: [
        session("opensecond", "running", "2026-11-24T09:00:00Z", { accountName: "Personal Claude" }),
        session("old", "completed", "2026-11-24T08:00:00Z", { accountName: "AWS Bedrock" }),
        session("lead", "running", "2026-11-24T09:00:00Z"),
      ],
      agentsNow: [
        { ...agent("lead-5", 5, true, "lead"), kind: "lead", machine: "machine-a", accountName: "AWS Bedrock" },
        { ...agent("agent-1", 5, false, "lead"), kind: "helper", machine: "machine-a", accountName: "AWS Bedrock" },
      ],
    } as unknown as OpenSecondState;
    const g = groupSessions(state, { workers: ["helper", "direct"] });
    expect([g.agents.map((a) => a.id), g.running.map((s) => s.id), g.recent.map((s) => s.id)]).toEqual([["agent-1"], ["mine"], []]);
    expect(g.hidden).toBe(3); // an ultra run's lead and OpenSecond's two sessions; that agent's own session is its agent row, never counted twice
    const bedrock = groupSessions(state, { accounts: ["AWS Bedrock"], machines: ["machine-a"] });
    expect([bedrock.agents.length, bedrock.running.length, bedrock.recent.map((s) => s.id)]).toEqual([2, 0, ["old"]]);
    expect(bedrock.picks.machines.map((p) => [p.key, p.count])).toEqual([
      ["machine-a", 3],
      ["machine-b", 1],
    ]);
  });

  it("puts each task's lead first", () => {
    expect(agentsByTask([agent("x", 1, false), agent("y", 2, false), agent("lead", 1, true)]).map((g) => g.map((a) => a.id))).toEqual([
      ["lead", "x"],
      ["y"],
    ]);
  });
});

describe("sessionsByTask", () => {
  it("groups by the first task, a running one's task first, then a waiting one's, then the newest; no task apart", () => {
    const run = session("run", "running", "2026-11-24T07:00:00Z", { tasks: [7] });
    const wait = session("wait", "waiting", "2026-11-24T06:00:00Z", { tasks: [8] });
    const old = session("old", "completed", "2026-11-24T05:00:00Z", { tasks: [7, 9] });
    const fresh = session("fresh", "completed", "2026-11-24T10:00:00Z", { tasks: [9] });
    const loose = session("loose", "completed", "2026-11-24T11:00:00Z");
    const g = sessionsByTask([run], [wait, fresh, loose, old], [{ id: 7, title: "Ship the build" }]);
    expect(g.byTask.map((t) => [t.key, t.title, t.running.map((s) => s.id), t.rest.map((s) => s.id)])).toEqual([
      [taskKey(7), "Ship the build", ["run"], ["old"]],
      [taskKey(8), null, [], ["wait"]],
      [taskKey(9), null, [], ["fresh"]],
    ]);
    expect(g.noTask.map((s) => s.id)).toEqual(["loose"]);
  });

  it("comes with the screen's lists", () => {
    const state = {
      sessions: [session("a", "running", "2026-11-24T09:00:00Z", { tasks: [3] }), session("b", "completed", "2026-11-24T08:00:00Z")],
      issues: [{ id: 3, title: "Three" }],
    } as unknown as OpenSecondState;
    const g = groupSessions(state);
    expect(g.byTask.map((t) => [t.title, t.running.length])).toEqual([["Three", 1]]);
    expect(g.noTask.map((s) => s.id)).toEqual(["b"]);
  });
});

describe("rows", () => {
  it("reads short", () => {
    expect(shortTitle("OpenSecond · Fix the build")).toBe("Fix the build");
    expect(
      sessionMeta(session("a", "completed", "", { tasks: [12, 13], project: "Garden", place: "Studio", accountName: "Personal" })),
    ).toBe(`${taskKey(12)}, ${taskKey(13)} · Garden · Studio · Personal`);
    expect(shortPath("/home/ada/Documents/opensecond")).toBe("~/Documents/opensecond");
    expect(shortPath("/Users/someone/code")).toBe("~/code");
    expect(shortPath("/srv/opensecond")).toBe("/srv/opensecond");
  });

  it("shows what it asks while it waits, else what it said, plain", () => {
    expect(sessionSummary(session("a", "waiting", "", { question: "Which **one**?", last: "x" }))).toBe("Which one?");
    expect(sessionSummary(session("a", "completed", "", { last: null, statusLine: "STATUS: done" }))).toBe("STATUS: done");
    expect(plainSessionText('💬 More natural: "a b" — 7/10 The `fix` is in.')).toBe("The fix is in.");
    const long = `${"word ".repeat(300)}and more`;
    expect(sessionSummary(session("a", "completed", "", { last: long }))?.endsWith("and …")).toBe(true);
  });
});

describe("elapsed", () => {
  it("reads like a stopwatch", () => {
    expect(elapsed(0, 42_000)).toBe("0:42");
    expect(elapsed(0, 725_000)).toBe("12:05");
    expect(elapsed(0, 3_733_000)).toBe("1:02:13");
    expect(elapsed(10_000, 0)).toBe("0:00");
  });
});

describe("models", () => {
  it("names a model from the server's list, else by its id", () => {
    expect(modelName("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(modelName("claude-x", [{ id: "claude-x", name: "X" }])).toBe("X");
    expect(modelName(null)).toBeNull();
    expect(modelName("claude-next-6", [{ id: "claude-next-6", name: "Next 6" }])).toBe("Next 6");
  });

  it("offers only the server's models, and none of its own", () => {
    const server = [{ id: "claude-next-6", name: "Next 6", in: 3, out: 15, note: "" }];
    expect(sessionModels(server)).toEqual([{ id: "claude-next-6", name: "Next 6" }]);
    expect(sessionModels([{ id: "claude-x", name: "" }])).toEqual([{ id: "claude-x", name: "claude-x" }]);
    expect(sessionModels([])).toEqual([]);
    expect(sessionModels(undefined)).toEqual([]);
  });

  it("names an effort from the server's choices, else capitalised", () => {
    const choices = [{ value: "xhigh", label: "Extra high" }];
    expect(effortName("xhigh", choices)).toBe("Extra high");
    expect(effortName("max")).toBe("Max");
  });
});

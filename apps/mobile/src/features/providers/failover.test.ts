import { describe, expect, it } from "vitest";
import { demoFailoverHistory } from "./fixtures";
import {
  exhaustionCountdown,
  exhaustionCountdownLabel,
  failoverLocationLabel,
  failoverTransitionLabel,
  filterFailoverEvents,
  groupFailoverEvents,
  outcomeLook,
} from "./failover";

describe("continuation outcome formatting", () => {
  it("maps known outcomes to labels and semantic tones, and handles future strings", () => {
    expect(outcomeLook("relinked")).toMatchObject({ label: "Relinked transcript", shortLabel: "Relinked", tone: "done" });
    expect(outcomeLook("resumed_shared")).toMatchObject({ label: "Resumed shared", shortLabel: "Resumed", tone: "done" });
    expect(outcomeLook("started_afresh")).toMatchObject({ label: "Started afresh", shortLabel: "Fresh", tone: "warning" });
    expect(outcomeLook("exhausted")).toMatchObject({ label: "Pool exhausted", shortLabel: "Exhausted", tone: "danger" });
    expect(outcomeLook("manual_reset")).toMatchObject({ label: "Manual reset", shortLabel: "Reset", tone: "muted" });
    expect(outcomeLook("custom_future_mode")).toMatchObject({ label: "Custom future mode", tone: "muted" });
  });
});

describe("failover filtering and day grouping", () => {
  const events = demoFailoverHistory.events;

  it("filters by pool, instance (from or to), device, and outcome", () => {
    expect(filterFailoverEvents(events, { pool: "home-claude" })).toHaveLength(2);
    expect(filterFailoverEvents(events, { pool: "other" })).toHaveLength(0);
    expect(filterFailoverEvents(events, { instance: "team" })).toHaveLength(2);
    expect(filterFailoverEvents(events, { instance: "personal" })).toHaveLength(1);
    expect(filterFailoverEvents(events, { outcome: "exhausted" })).toHaveLength(1);
    expect(filterFailoverEvents(events, { device: "MacBook" })).toHaveLength(0);
  });

  it("groups events by Today, Yesterday, and calendar dates in order", () => {
    const now = Date.parse("2026-12-10T15:00:00Z");
    const older = { ...events[1]!, id: 5, at: "2026-12-05T11:00:00Z" };
    const groups = groupFailoverEvents([...events, older], now);
    expect(groups.map((g) => g.title)).toEqual(["Today", "Yesterday", "5 Dec"]);
    expect(groups[0]?.events.map((e) => e.id)).toEqual([10]);
    expect(groups[1]?.events.map((e) => e.id)).toEqual([9]);
    expect(groups[2]?.events.map((e) => e.id)).toEqual([5]);
  });
});

describe("exhaustion countdowns and labels", () => {
  it("computes remaining duration labels until cooldown reset", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(exhaustionCountdown(null, now)).toBeNull();
    expect(exhaustionCountdown("not-a-date", now)).toBeNull();
    expect(exhaustionCountdown("2026-12-10T11:59:00Z", now)).toMatchObject({ expired: true, label: "Cooldown ended" });
    expect(exhaustionCountdownLabel("2026-12-10T12:00:35Z", now)).toBe("Resumes in 35s");
    expect(exhaustionCountdownLabel("2026-12-10T12:14:00Z", now)).toBe("Resumes in 14 min");
    expect(exhaustionCountdownLabel("2026-12-10T13:25:00Z", now)).toBe("Resumes in 1h 25m");
    expect(exhaustionCountdownLabel("2026-12-10T14:00:00Z", now)).toBe("Resumes in 2h");
  });

  it("formats transition and location labels", () => {
    expect(failoverTransitionLabel(demoFailoverHistory.events[0]!)).toEqual({ from: "Personal Claude", to: "Team Max" });
    expect(failoverTransitionLabel(demoFailoverHistory.events[1]!)).toEqual({ from: "Team Max", to: null });
    expect(failoverLocationLabel(demoFailoverHistory.events[0]!, "Home Claude")).toBe("Home Claude · Home (PC) · Room #1");
    expect(failoverLocationLabel(demoFailoverHistory.events[1]!)).toBe("home-claude · Home (PC) · Session sess-demo-9");
  });
});

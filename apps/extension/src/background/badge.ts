// The toolbar icon: its badge (ON while OpenSecond drives, II paused, ! when the owner is needed) and its title.

import { clock, pausedNow } from "../pause";
import { attached } from "./held";
import { session, settings } from "./state";
import { ready } from "./wire";

/** Draws the icon as things are now. */
export async function badge(): Promise<void> {
  const { handoff } = await session();
  const paused = pausedNow((await settings()).paused, Date.now());
  const on = attached.size > 0;
  await chrome.action.setBadgeText({ text: handoff ? "!" : paused ? "II" : on ? "ON" : "" });
  await chrome.action.setBadgeBackgroundColor({ color: handoff ? "#f59e0b" : paused ? "#6b7280" : "#2563eb" });
  await chrome.action.setTitle({
    title: !ready()
      ? "OpenSecond: not connected"
      : handoff
        ? `OpenSecond needs you: ${handoff}`
        : paused
          ? `OpenSecond: paused, back by itself at ${clock(paused.until)}`
          : on
            ? "OpenSecond is driving in this Chrome"
            : "OpenSecond: ready",
  });
}

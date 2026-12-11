// The hero's working model of OpenSecond. Three scenes (a trip to book, a reply to send, a morning brief), each a short
// trace of what Second did, the notes from memory it used, and one sign-off that can be given on the Mac or on the
// phone and shows on both. index.html ships the New York scene already drawn, so the page reads without JavaScript;
// this script takes over on the first tab, replay or answer. Motion follows prefers-reduced-motion: with it, every
// scene is drawn at once.
import { mount } from "./orb.js?v=f067307bea";

const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, still.matches ? 0 : ms));

const WAITING = { text: "Waiting for your sign-off", where: "Mac · Phone" };
const ALSO_ON_PHONE = "Also on your phone";
const APPROVE_HERE = "Approve here or on your Mac";

export const SCENES = {
  nyc: {
    request: "Book New York for Tuesday.",
    steps: [
      { doing: "Searching nonstop flights to JFK", done: "Searched nonstop flights to JFK", where: "Chrome" },
      { doing: "Matching your preferences and calendar", done: "Matched your preferences and calendar", where: "Memory", recalls: [0, 1, 2] },
      { doing: "Filling in checkout", done: "Filled in checkout", where: "Chrome" },
    ],
    reply: "Found the 8:15 AM nonstop to JFK for $248, aisle seat. Checkout is ready.",
    memory: [
      { label: "Preferences", value: "Morning nonstop, aisle seat", from: "saved" },
      { label: "Calendar", value: "Open Tue before 2 PM EST", from: "Google Calendar" },
      { label: "Hotel", value: "Check-in SoHo, Tue 3 PM", from: "Gmail · Nov 28" },
    ],
    signoff: {
      title: "Checkout in Chrome",
      detail: `Your saved card · ${ALSO_ON_PHONE}`,
      yes: "Confirm $248",
      phoneTitle: "Book 8:15 AM nonstop to JFK for $248?",
      approved: { step: "Booked after your sign-off", short: "Booked", line: "Booked. The confirmation is in your inbox." },
      cancelled: { step: "Cancelled at your sign-off", short: "Not booked", line: "Not booked. The itinerary stays saved." },
    },
  },
  alex: {
    request: "Reply to Alex about the Q1 scope.",
    steps: [
      { doing: "Reading Alex's message", done: "Read Alex's message", where: "Slack", recalls: [0] },
      { doing: "Checking the latest budget", done: "Checked the revised budget", where: "Memory", recalls: [1] },
      { doing: "Drafting in your usual tone", done: "Drafted in your usual tone", where: "Memory", recalls: [2] },
    ],
    reply: "Drafted a short confirmation of the revised $18k budget. It goes out when you say so.",
    memory: [
      { label: "Alex", value: "Waiting on Q1 scope", from: "Slack · 2h ago" },
      { label: "Budget", value: "$18k", was: "$12k", from: "updated 2 days ago" },
      { label: "Tone", value: "Short plain text, no bullets", from: "learned" },
    ],
    signoff: {
      title: "“Hi Alex, confirmed: $18k works for Q1. Signed doc today.”",
      detail: `Slack · Direct message · ${ALSO_ON_PHONE}`,
      yes: "Send reply",
      phoneTitle: "Send your reply to Alex in Slack?",
      approved: { step: "Sent after your sign-off", short: "Reply sent", line: "Sent to Alex in Slack. Loop closed." },
      cancelled: { step: "Cancelled at your sign-off", short: "Not sent", line: "Kept as a draft. Nothing was sent." },
    },
  },
  morning: {
    meta: "Monday, 8:30 AM EST · Morning brief",
    steps: [
      { doing: "Reading overnight email and Slack", done: "Read overnight email and Slack", where: "Gmail · Slack", recalls: [0, 1] },
      { doing: "Checking today's calendar", done: "Checked today's calendar", where: "Google Calendar" },
      { doing: "Setting aside low-priority mail", done: "Set aside 14 newsletters", where: "Memory", recalls: [2] },
    ],
    reply: "Good morning. Two things need you today: the Stripe webhook key expires in 3 hours, and Maya is waiting on the investor update. A draft is ready.",
    memory: [
      { label: "Urgent", value: "Stripe webhook key expires in 3h", from: "surfacing now", tone: "urgent" },
      { label: "Waiting", value: "Maya on investor update", from: "draft ready" },
      { label: "Ignored", value: "14 low-priority newsletters", from: "filtered", tone: "quiet" },
    ],
    signoff: {
      title: "Investor update draft for Maya",
      detail: `Slack · Direct message · ${ALSO_ON_PHONE}`,
      no: "Not now",
      held: "Held",
      yes: "Send draft",
      phoneTitle: "Send Maya the investor update draft?",
      approved: { step: "Sent after your sign-off", short: "Draft sent", line: "Sent to Maya in Slack. Next: the Stripe key." },
      cancelled: { step: "Held at your sign-off", short: "Held for later", line: "Held for later. The draft stays saved." },
    },
  },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function spoken(who, text) {
  const p = el("p");
  p.append(el("span", "sr", `${who}: `), text);
  return p;
}

function stepNode(text, where, state) {
  const li = el("li", "step");
  li.dataset.step = state;
  const dot = el("span", "step-dot");
  dot.setAttribute("aria-hidden", "true");
  li.append(dot, el("span", "step-t", text), el("span", "step-src", where));
  return li;
}

function setStep(li, text, where, state) {
  if (!li) return;
  li.dataset.step = state;
  li.querySelector(".step-t").textContent = text;
  li.querySelector(".step-src").textContent = where;
}

function noteNode(note, lit) {
  const row = el("div", "note");
  row.dataset.lit = lit ? "true" : "false";
  if (note.tone) row.dataset.tone = note.tone;
  const value = el("dd", "note-v", note.value);
  if (note.was) value.append(el("del", null, note.was));
  row.append(el("dt", null, note.label), el("dd", "note-src", note.from), value);
  return row;
}

const check = () => {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "ask-mark");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m3.5 8.5 3 3 6-7");
  svg.append(path);
  return svg;
};

const cross = () => {
  const svg = check();
  svg.firstChild.setAttribute("d", "M4.5 4.5l7 7M11.5 4.5l-7 7");
  return svg;
};

export function demo(root, { stage = null, phone = null, onPresence, onApproved } = {}) {
  if (!root) return null;
  const feed = root.querySelector("[data-feed]");
  const slot = root.querySelector("[data-askslot]");
  const notes = root.querySelector("[data-brain-list]");
  const tabs = [...root.querySelectorAll("[data-room-tab]")];
  const replayButton = root.querySelector("[data-demo-replay]");
  const phoneTitle = phone?.querySelector("[data-phone-title]");
  const phoneBody = phone?.querySelector("[data-phone-body]");
  const phoneActions = phone?.querySelector("[data-phone-actions]");
  const phoneNo = phoneActions?.querySelector('[data-answer="no"]');

  let current = root.dataset.activeRoom || "nyc";
  let run = 0;
  const answers = {};

  // The first interaction ends the one-time entrance animation of the scene index.html ships.
  const live = () => stage?.classList.add("is-live");

  const presence = (state) => onPresence?.(state);

  function selectTab(id) {
    root.dataset.activeRoom = id;
    for (const tab of tabs) tab.setAttribute("aria-current", tab.dataset.roomTab === id ? "true" : "false");
  }

  function phoneState(state, { title = "", body = "", no = null } = {}) {
    if (!phone) return;
    phone.dataset.state = state;
    if (phoneTitle) phoneTitle.textContent = title;
    if (phoneBody) phoneBody.textContent = body;
    if (phoneActions) phoneActions.hidden = !no;
    if (phoneNo && no) phoneNo.textContent = no;
  }

  // "Approved" or, for a no, the scene's own word for it ("Cancelled", "Held").
  const verbOf = (scene, choice) => (choice === "yes" ? "Approved" : scene.signoff.held || "Cancelled");

  function askBar(scene) {
    const s = scene.signoff;
    const bar = el("div", "ask");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Second needs your sign-off");
    const copy = el("div", "ask-copy");
    copy.append(el("p", "ask-t", s.title), el("p", "ask-d", s.detail));
    const buttons = el("div", "ask-b");
    const no = el("button", "btn-ghost", s.no || "Cancel");
    no.type = "button";
    no.dataset.answer = "no";
    const yes = el("button", "btn-solid", s.yes);
    yes.type = "button";
    yes.dataset.answer = "yes";
    buttons.append(no, yes);
    bar.append(copy, buttons);
    return bar;
  }

  function resolvedBar(scene, { choice, device }) {
    const outcome = choice === "yes" ? scene.signoff.approved : scene.signoff.cancelled;
    const bar = el("div", "ask is-done");
    bar.setAttribute("role", "status");
    bar.dataset.choice = choice;
    const copy = el("div", "ask-copy");
    const where = device === "phone" ? "phone" : "Mac";
    copy.append(choice === "yes" ? check() : cross(), el("p", "ask-t", outcome.line), el("p", "ask-d", `${verbOf(scene, choice)} on your ${where} · just now`));
    bar.append(copy);
    return bar;
  }

  function showSignoff(scene) {
    if (!slot) return;
    slot.replaceChildren(askBar(scene));
    slot.hidden = false;
  }

  function showResolved(scene, answer) {
    const outcome = answer.choice === "yes" ? scene.signoff.approved : scene.signoff.cancelled;
    setStep(feed?.querySelector('.step[data-step="waiting"]'), outcome.step, answer.device === "phone" ? "Phone" : "Mac", answer.choice === "yes" ? "done" : "stopped");
    if (slot) {
      slot.replaceChildren(resolvedBar(scene, answer));
      slot.hidden = false;
    }
    const verb = verbOf(scene, answer.choice);
    phoneState("done", {
      title: outcome.short,
      body: answer.device === "phone" ? `${verb} here · synced to your Mac` : `${verb} on your Mac · synced here`,
    });
  }

  function drawMemory(scene, lit) {
    notes?.replaceChildren(...scene.memory.map((note) => noteNode(note, lit)));
  }

  function recall(indexes, on) {
    const rows = notes ? [...notes.children] : [];
    for (const i of indexes || []) {
      const row = rows[i];
      if (!row) continue;
      row.dataset.lit = "true";
      row.toggleAttribute("data-active", on);
    }
  }

  async function play(id, { animate }) {
    const scene = SCENES[id];
    if (!scene) return;
    const my = ++run;
    const gone = () => my !== run;
    current = id;
    selectTab(id);
    const answer = answers[id];
    const quick = !animate || still.matches;

    feed.replaceChildren();
    if (slot) {
      slot.replaceChildren();
      slot.hidden = true;
    }
    phoneState("idle");
    drawMemory(scene, quick);
    if (!quick) presence("working");

    if (!quick) await pause(160);
    if (gone()) return;
    if (scene.request) {
      const li = el("li", "say-you");
      li.append(spoken("You", scene.request));
      feed.append(li);
    } else {
      const li = el("li", "say-meta");
      li.append(el("p", null, scene.meta));
      feed.append(li);
    }

    const list = el("ol", "trace");
    list.setAttribute("aria-label", "What Second did");
    const steps = scene.steps.map((s) => stepNode(quick ? s.done : s.doing, s.where, quick ? "done" : "pending"));
    const waiting = stepNode(WAITING.text, WAITING.where, quick ? "waiting" : "pending");
    list.append(...steps, waiting);
    const traceItem = el("li", "trace-li");
    traceItem.append(list);
    if (!quick) await pause(320);
    if (gone()) return;
    feed.append(traceItem);

    if (!quick) {
      for (const [i, s] of scene.steps.entries()) {
        await pause(i === 0 ? 260 : 120);
        if (gone()) return;
        setStep(steps[i], s.doing, s.where, "running");
        recall(s.recalls, true);
        await pause(820);
        if (gone()) return;
        setStep(steps[i], s.done, s.where, "done");
        recall(s.recalls, false);
      }
      recall(scene.memory.map((_, i) => i), false);
      setStep(waiting, WAITING.text, WAITING.where, "waiting");
      await pause(300);
      if (gone()) return;
    }

    const reply = el("li", "say-second");
    const who = el("span", "who");
    who.setAttribute("aria-hidden", "true");
    const orb = el("span");
    orb.dataset.orb = "mini";
    orb.dataset.tap = "off";
    who.append(mount(orb));
    reply.append(who, spoken("Second", scene.reply));
    feed.append(reply);
    presence("active");

    if (answer) {
      showResolved(scene, answer);
      return;
    }
    if (!quick) await pause(320);
    if (gone()) return;
    showSignoff(scene);
    if (!quick) await pause(650);
    if (gone()) return;
    phoneState("ask", { title: scene.signoff.phoneTitle, body: APPROVE_HERE, no: scene.signoff.no || "Cancel" });
  }

  function answerWith(choice, device) {
    const scene = SCENES[current];
    if (!scene || answers[current]) return;
    // Only an answer to a sign-off that is on screen counts.
    if (!slot?.querySelector("[data-answer]")) return;
    live();
    answers[current] = { choice, device };
    showResolved(scene, answers[current]);
    if (choice === "yes") onApproved?.();
  }

  root.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const tab = target?.closest("[data-room-tab]");
    if (tab) {
      const id = tab.dataset.roomTab;
      if (id && SCENES[id] && id !== current) {
        live();
        play(id, { animate: !answers[id] });
      }
      return;
    }
    const button = target?.closest("[data-answer]");
    if (button) answerWith(button.dataset.answer === "yes" ? "yes" : "no", "mac");
  });

  phone?.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-answer]") : null;
    if (button && phone.dataset.state === "ask") answerWith(button.dataset.answer === "yes" ? "yes" : "no", "phone");
  });

  replayButton?.addEventListener("click", () => {
    live();
    delete answers[current];
    play(current, { animate: true });
  });

  return {
    select: (id) => {
      if (!SCENES[id]) return;
      live();
      play(id, { animate: !answers[id] });
    },
    replay: () => replayButton?.click(),
    answer: (choice, device = "mac") => answerWith(choice, device),
    get current() {
      return current;
    },
  };
}

// The hero's working model of OpenSecond. Three scenes (a trip to book, a reply to send, a morning brief), each a short
// trace of what Second did, the notes it remembered and used, and one OK that can be given on the Mac or on the phone
// and shows on both. index.html ships the New York scene already drawn, so the page reads without JavaScript; this
// script takes over on the first tab, replay or answer. Motion follows prefers-reduced-motion: with it, every scene is
// drawn at once. The words are everyday ones on purpose: the page is for people who have never set up an assistant.
import { mount } from "./orb.js?v=9b07135a15";

const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, still.matches ? 0 : ms));

const WAITING = { text: "Waiting for your OK", where: "Mac · Phone" };
const ALSO_ON_PHONE = "Also on your phone";
const APPROVE_HERE = "Approve here or on your Mac";
const FROM_MEMORY = "From memory";

export const SCENES = {
  nyc: {
    request: "Book New York for Tuesday.",
    steps: [
      { doing: "Searching nonstop flights to JFK", done: "Searched nonstop flights to JFK", where: "Chrome" },
      { doing: "Checking your usual seat and your calendar", done: "Checked your usual seat and your calendar", where: FROM_MEMORY, recalls: [0, 1, 2] },
      { doing: "Filling in checkout", done: "Filled in checkout", where: "Chrome" },
    ],
    reply: "Found the 8:15\u00a0AM nonstop to JFK for $248, aisle seat. Checkout is ready.",
    memory: [
      { value: "Morning aisle seat", from: "From your past trips" },
      { value: "Free before 2\u00a0PM EST", from: "Google Calendar" },
      { value: "Hotel in SoHo, 3\u00a0PM", from: "Gmail · Nov 28" },
    ],
    signoff: {
      title: "Checkout in Chrome",
      detail: `Your saved card · ${ALSO_ON_PHONE}`,
      yes: "Confirm $248",
      phoneTitle: "Book 8:15\u00a0AM nonstop to JFK for $248?",
      approved: { step: "Booked after your OK", short: "Booked", line: "Booked. The confirmation is in your inbox." },
      cancelled: { step: "Cancelled by you", short: "Not booked", line: "Not booked. The trip plan stays saved." },
    },
  },
  alex: {
    request: "Reply to Alex about the budget.",
    steps: [
      { doing: "Reading Alex's message", done: "Read Alex's message", where: "Slack", recalls: [0] },
      { doing: "Checking the latest budget", done: "Checked the latest budget", where: FROM_MEMORY, recalls: [1] },
      { doing: "Writing it the way you usually do", done: "Wrote it the way you usually do", where: FROM_MEMORY, recalls: [2] },
    ],
    reply: "Drafted a short reply saying the new $18k budget works. It goes out when you say so.",
    memory: [
      { value: "Alex is waiting on your answer", from: "Slack · 2 hours ago" },
      { value: "Budget is now $18k", was: "$12k", from: "Changed 2 days ago" },
      { value: "Short and friendly, no bullet points", from: "Learned from your replies" },
    ],
    signoff: {
      title: "“Hi Alex, $18k works for us. I’ll sign today.”",
      detail: `Slack message · ${ALSO_ON_PHONE}`,
      yes: "Send reply",
      phoneTitle: "Send your reply to Alex in Slack?",
      approved: { step: "Sent after your OK", short: "Reply sent", line: "Sent to Alex in Slack." },
      cancelled: { step: "Cancelled by you", short: "Not sent", line: "Kept as a draft. Nothing was sent." },
    },
  },
  morning: {
    meta: "Monday, 8:30\u00a0AM EST · Morning brief",
    steps: [
      { doing: "Reading overnight email and Slack", done: "Read overnight email and Slack", where: "Gmail · Slack", recalls: [1] },
      { doing: "Checking today's calendar", done: "Checked today's calendar", where: "Google Calendar", recalls: [0] },
      { doing: "Setting aside newsletters", done: "Set aside 14 newsletters", where: "Gmail", recalls: [2] },
    ],
    reply: "Good morning. Two things need you today: your call with the Toronto team moved to 11\u00a0AM, and Maya is waiting on your notes for Thursday. A draft is ready.",
    memory: [
      { value: "Toronto call at 11\u00a0AM", was: "10\u00a0AM", from: "Google Calendar · moved today", tone: "urgent" },
      { value: "Maya needs your notes by Thursday", from: "Slack · yesterday" },
      { value: "14 newsletters set aside", from: "Gmail", tone: "quiet" },
    ],
    signoff: {
      title: "Your notes for Maya",
      detail: `Slack message · ${ALSO_ON_PHONE}`,
      no: "Not now",
      held: "Held",
      yes: "Send notes",
      phoneTitle: "Send Maya your notes for Thursday?",
      approved: { step: "Sent after your OK", short: "Notes sent", line: "Sent to Maya in Slack." },
      cancelled: { step: "Held for later", short: "Held for later", line: "Held for later. The draft stays saved." },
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

// One thing Second remembered: the note itself, then where it came from. A note that changed keeps its old value,
// crossed out.
function noteNode(note, lit) {
  const row = el("div", "note");
  row.dataset.lit = lit ? "true" : "false";
  if (note.tone) row.dataset.tone = note.tone;
  const value = el("dt", "note-v", note.value);
  if (note.was) value.append(el("del", null, note.was));
  row.append(value, el("dd", "note-src", note.from));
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
    bar.setAttribute("aria-label", "Second needs your OK");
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

// Working model of the OpenSecond desktop & synced mobile apps: rooms, live plan checklist ticks,
// companion Presence Orb states, and synchronized approval card ("Go ahead" / "Stop") across Desktop and Phone.
// Respects prefers-reduced-motion and stops auto-cycling immediately on any user interaction.
import { mount, setState, pulse } from "./orb.js?v=8a4c2f91e0";

const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const wait = (ms) => new Promise((r) => setTimeout(r, still.matches ? 0 : ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export const ROOMS = {
  lisbon: {
    name: "Lisbon trip",
    hint: "Flights for the 12th · Chrome",
    dot: "#FF9500",
    prompt: "Find a morning nonstop to Lisbon on the 12th under $250 and hold it.",
    plan: [
      "Open flights in your Chrome tab group",
      "Compare 14 nonstop morning options",
      "Fill passenger details up to checkout",
      "Wait for your OK before paying",
    ],
    script: [
      ["you", "Find me a morning flight to Lisbon on the 12th, under $250, and hold it."],
      ["work", "Opening flights in your Chrome, Personal profile"],
      ["work", "Comparing 14 nonstop morning flights"],
      ["work", "Filling details up to checkout"],
      ["agent", "Found the 9:40 nonstop for $212 with an aisle seat. Everything is filled in up to payment."],
    ],
    ask: {
      q: "Book the 9:40 nonstop on 12 Dec for $212?",
      d: "Pays with your saved card in Chrome. Synced to your phone.",
    },
    yes: [
      ["work", "Completing booking & saving confirmation"],
      ["agent", "Booked. Confirmation is in your inbox and synced to your phone."],
    ],
    no: [["agent", "Left unbooked. The itinerary stays saved in this room."]],
  },
  whatsapp: {
    name: "WhatsApp reply",
    hint: "WhatsApp · Google Calendar",
    dot: "#25D366",
    prompt: "Check unread WhatsApp about Thursday's workshop and draft a reply.",
    plan: [
      "Read unread WhatsApp thread locally",
      "Check Thursday afternoon on Google Calendar",
      "Draft reply and wait for your OK",
    ],
    script: [
      ["you", "Check the unread WhatsApp thread about Thursday's workshop and draft a reply."],
      ["work", "Reading unread WhatsApp messages on your computer"],
      ["work", "Checking Thursday 2:00–5:00 PM in Google Calendar"],
      ["agent", "They asked if 3:00 PM Thursday works. You're open 2:30–5:00 PM — reply drafted below."],
    ],
    ask: {
      q: "Send WhatsApp reply: “Thursday at 3:00 PM works great — see you then!”?",
      d: "Sends from your own WhatsApp only after your OK.",
    },
    yes: [
      ["work", "Sending approved WhatsApp reply"],
      ["agent", "Sent on WhatsApp and added a 3:00 PM Thursday hold to your calendar."],
    ],
    no: [["agent", "Draft kept in this room — nothing was sent on WhatsApp."]],
  },
  morning: {
    name: "Morning brief",
    hint: "Routine · 8:30 AM · Gmail & Slack",
    dot: "#34C759",
    prompt: "Daily 8:30 AM brief across Gmail, Slack, and Google Calendar.",
    plan: [
      "Scan 38 unread emails in Gmail (read-only)",
      "Summarize @mentions across Slack channels",
      "Compile today's schedule & priorities",
    ],
    script: [
      ["meta", "Scheduled routine · 8:30 AM · This Mac (Local)"],
      ["work", "Reading Gmail (read-only) and Slack"],
      ["work", "Checking today's Google Calendar"],
      ["agent", "Good morning. Two emails need a reply, Design asked in Slack about the preview link, and your first call is at 10:30."],
    ],
  },
  home: {
    name: "Home",
    hint: "Birthdays, bills, reminders",
    dot: "#AF52DE",
    prompt: "Remember Mum's birthday is 3 March and remind me a week before.",
    plan: [
      "Save date to local Markdown memory",
      "Schedule reminder for 24 February",
      "Keep private on your own machine",
    ],
    script: [
      ["you", "Remember that Mum's birthday is 3 March, and remind me a week before."],
      ["work", "Saving a fact to local memory"],
      ["agent", "Saved locally. I'll remind you on 24 February with gift ideas if you want them."],
    ],
  },
};

export function demo(root, { phoneRoot = null, autoplay = false, onAsk, onDone, onWork, onUndo, onRoom, onState, fast } = {}) {
  if (!root) return null;
  const feed = root.querySelector("[data-feed]");
  const status = root.querySelector("[data-status]");
  const slot = root.querySelector("[data-askslot]");
  const title = root.querySelector("[data-room-title]");
  const hint = root.querySelector("[data-room-hint]");
  const counts = root.querySelectorAll("[data-needs-count]");
  const live = root.querySelector("[data-live]");
  const av = root.querySelector("[data-agent-orb]");
  if (av) mount(av);

  // Synced Mobile view elements (optional)
  const phRoom = phoneRoot?.querySelector("[data-phone-room]");
  const phBadge = phoneRoot?.querySelector("[data-phone-badge]");
  const phPrompt = phoneRoot?.querySelector("[data-phone-prompt]");
  const phPlan = phoneRoot?.querySelector("[data-phone-plan]");
  const phStatus = phoneRoot?.querySelector("[data-phone-status]");
  const phAsk = phoneRoot?.querySelector("[data-phone-ask]");
  const phResult = phoneRoot?.querySelector("[data-phone-result]");

  const played = {};
  let token = 0;
  let current = "lisbon";
  let answered = {}; // keyed by room id ("yes" | "no")
  let userInteracted = false;
  let planItems = [];
  let phonePlanItems = [];

  const cycleOrder = ["lisbon", "whatsapp"];

  const setNeeds = (n) => {
    counts.forEach((b) => {
      b.textContent = n;
      b.hidden = !n;
    });
  };
  setNeeds(1);

  const setPhoneBadge = (label, state) => {
    if (!phBadge) return;
    phBadge.textContent = label;
    phBadge.dataset.state = state;
  };

  const bubble = ([kind, text]) => {
    const li = document.createElement("li");
    li.className = `msg msg-${kind}`;
    if (kind === "meta") {
      li.innerHTML = `<span>${esc(text)}</span>`;
    } else if (kind === "agent") {
      li.innerHTML = `<span class="who" aria-hidden="true"><span class="mini-orb" data-orb="mini" data-tap="off"></span></span><p><span class="sr">OpenSecond: </span>${esc(text)}</p>`;
    } else {
      li.innerHTML = `<p><span class="sr">You: </span>${esc(text)}</p>`;
    }
    li.querySelectorAll("[data-orb]").forEach(mount);
    return li;
  };

  const buildPlanCard = (steps) => {
    const li = document.createElement("li");
    li.className = "msg msg-plan";
    const list = document.createElement("ol");
    list.className = "plan-timeline";
    planItems = (steps || []).map((label) => {
      const step = document.createElement("li");
      step.className = "plan-step";
      step.dataset.step = "pending";
      const icon = document.createElement("span");
      icon.className = "plan-dot";
      icon.setAttribute("aria-hidden", "true");
      const txt = document.createElement("span");
      txt.className = "plan-t";
      txt.textContent = label;
      step.append(icon, txt);
      list.append(step);
      return step;
    });
    li.append(list);
    return li;
  };

  const renderPhonePlan = (steps) => {
    if (!phPlan) return;
    phPlan.innerHTML = "";
    phonePlanItems = (steps || []).map((label) => {
      const li = document.createElement("li");
      li.className = "phone-step";
      li.dataset.step = "pending";
      const dot = document.createElement("span");
      dot.className = "phone-step-dot";
      dot.setAttribute("aria-hidden", "true");
      const txt = document.createElement("span");
      txt.className = "phone-step-t";
      txt.textContent = label;
      li.append(dot, txt);
      phPlan.append(li);
      return li;
    });
  };

  const setStepState = (index, state) => {
    if (planItems[index]) planItems[index].dataset.step = state;
    if (phonePlanItems[index]) phonePlanItems[index].dataset.step = state;
  };

  const working = (text) => {
    if (status) {
      status.hidden = !text;
      status.innerHTML = text ? `<span class="spin" aria-hidden="true"></span><span>${esc(text)}</span>` : "";
    }
    if (phStatus) {
      phStatus.hidden = !text;
      phStatus.textContent = text || "";
    }
    if (av) setState(av, text ? "working" : "active");
    if (live) live.dataset.state = text ? "browsing" : answered[current] === "yes" ? "done" : "idle";
    if (text) {
      setPhoneBadge("Working…", "working");
      onState?.("working");
    }
    onWork?.(!!text);
  };

  const showAskCards = (id) => {
    const room = ROOMS[id];
    if (!room?.ask) return;
    if (slot) {
      slot.innerHTML =
        `<div class="ask" role="group" aria-label="${esc(room.name)} needs approval">` +
        `<p class="ask-h"><span class="ask-dot" aria-hidden="true"></span><span>${esc(room.name)}</span></p>` +
        `<p class="ask-q">${esc(room.ask.q)}</p>` +
        `<p class="ask-d">${esc(room.ask.d)}</p>` +
        `<div class="ask-b">` +
        `<button type="button" class="btn-yes" data-answer="yes">Approve</button>` +
        `<button type="button" class="btn-no" data-answer="no">Stop</button>` +
        `</div></div>`;
      slot.hidden = false;
    }
    if (phAsk) {
      phAsk.innerHTML =
        `<p class="ph-ask-tag">Needs approval</p>` +
        `<p class="ph-ask-q">${esc(room.ask.q)}</p>` +
        `<div class="ph-ask-b">` +
        `<button type="button" class="btn-yes" data-answer="yes">Approve</button>` +
        `<button type="button" class="btn-no" data-answer="no">Stop</button>` +
        `</div>`;
      phAsk.hidden = false;
    }
    if (phResult) {
      phResult.hidden = true;
      phResult.innerHTML = "";
    }
    setPhoneBadge("Needs approval", "needs");
    setNeeds(1);
    onState?.("needs");
    requestAnimationFrame(() => {
      if (feed) feed.scrollTop = feed.scrollHeight;
    });
  };

  const showDoneCards = (id, choice, quietResultOnly = false) => {
    const room = ROOMS[id];
    const approved = choice === "yes";
    if (slot) {
      slot.innerHTML =
        `<div class="toast" role="status" data-choice="${approved ? "yes" : "no"}">` +
        `<span class="toast-msg"><i class="toast-dot" aria-hidden="true"></i>${approved ? "Approved" : "Stopped"}</span>` +
        `<button type="button" data-undo>Undo</button></div>`;
      slot.hidden = false;
    }
    if (phAsk) {
      phAsk.hidden = true;
      phAsk.innerHTML = "";
    }
    if (phResult) {
      const summary = approved
        ? room.yes?.[room.yes.length - 1]?.[1] || "Done."
        : room.no?.[0]?.[1] || "Stopped.";
      phResult.innerHTML =
        `<div class="ph-res-head"><span class="ph-res-dot" aria-hidden="true"></span><b>${approved ? "Approved" : "Stopped"}</b>` +
        `<button type="button" data-undo>Undo</button></div>` +
        `<p>${esc(summary)}</p>`;
      phResult.dataset.choice = choice;
      phResult.hidden = false;
    }
    if (!quietResultOnly) {
      setPhoneBadge(approved ? "Done" : "Paused", approved ? "done" : "idle");
    }
    setNeeds(0);
    onState?.(approved ? "done" : "active");
  };

  async function play(id, fresh, { allowCycle = false } = {}) {
    const my = ++token;
    current = id;
    const room = ROOMS[id];
    if (!room) return;
    root.dataset.activeRoom = id;
    onRoom?.(id);

    if (title) title.textContent = room.name;
    if (hint) hint.textContent = room.hint;
    if (phRoom) phRoom.textContent = room.name;
    if (phPrompt) phPrompt.textContent = room.prompt || "";

    root.querySelectorAll("[data-room]").forEach((b) => {
      b.setAttribute("aria-current", b.dataset.room === id ? "true" : "false");
    });
    document.querySelectorAll("[data-room-tab]").forEach((b) => {
      b.setAttribute("aria-current", b.dataset.roomTab === id ? "true" : "false");
    });

    if (feed) feed.innerHTML = "";
    if (slot) {
      slot.hidden = true;
      slot.innerHTML = "";
    }
    if (phAsk) {
      phAsk.hidden = true;
      phAsk.innerHTML = "";
    }
    if (phResult) {
      phResult.hidden = true;
      phResult.innerHTML = "";
    }
    renderPhonePlan(room.plan || []);
    working("");
    setPhoneBadge(room.ask ? "Watching" : "Active", "working");
    onState?.("active");

    const myAnswer = room.ask ? answered[id] : null;
    const quick = still.matches || (played[id] && !fresh);
    const lines = room.script.concat(myAnswer && room[myAnswer] ? room[myAnswer] : []);
    let planAdded = false;
    let workIdx = 0;

    for (const l of lines) {
      if (my !== token) return;
      if (l[0] === "you" || l[0] === "meta") {
        if (!quick) await wait(fast ? 140 : 320);
        if (my !== token) return;
        feed.append(bubble(l));
        if (!planAdded && room.plan?.length) {
          planAdded = true;
          feed.append(buildPlanCard(room.plan));
        }
        feed.scrollTop = feed.scrollHeight;
        continue;
      }

      if (l[0] === "work") {
        if (!quick) {
          setStepState(workIdx, "running");
          working(l[1]);
          await wait(fast && !played[id] ? 520 : 900);
          if (my !== token) return;
        }
        setStepState(workIdx, "done");
        workIdx += 1;
        continue;
      }

      // Agent reply
      if (!quick) await wait(fast ? 180 : 260);
      if (my !== token) return;
      working("");
      if (room.plan?.length) {
        const lastIdx = room.plan.length - 1;
        if (room.ask && !myAnswer) {
          setStepState(lastIdx, "waiting");
        } else {
          setStepState(lastIdx, myAnswer === "no" ? "stopped" : "done");
        }
      }
      feed.append(bubble(l));
      feed.scrollTop = feed.scrollHeight;
    }

    working("");
    played[id] = true;

    if (room.ask) {
      if (!myAnswer) {
        showAskCards(id);
        if (av) setState(av, "needs");
        onAsk?.();

        if (allowCycle && autoplay && !still.matches && !userInteracted) {
          await wait(3000);
          if (my !== token || userInteracted || answered[id]) return;
          const phYes = phAsk?.querySelector('[data-answer="yes"]');
          if (phYes) {
            phYes.classList.add("is-tapping");
            await wait(420);
            phYes.classList.remove("is-tapping");
          }
          if (my !== token || userInteracted || answered[id]) return;
          await answer("yes", false, { fromAutoplay: true, cycleToken: my });
        }
      } else {
        showDoneCards(id, myAnswer);
      }
    } else {
      setPhoneBadge("Ready", "done");
      setNeeds(0);
      onState?.("active");
    }
  }

  async function answer(choice, quiet, { fromAutoplay = false, cycleToken = null } = {}) {
    const id = current;
    const room = ROOMS[id];
    if (!room?.ask) {
      onDone?.(choice, quiet);
      return;
    }
    const my = cycleToken ?? ++token;
    answered[id] = choice;
    setNeeds(0);
    if (!played[id]) {
      onDone?.(choice, quiet);
      return;
    }

    const lastIdx = (room.plan?.length || 1) - 1;
    if (choice === "yes") {
      setStepState(lastIdx, "running");
      setPhoneBadge("Finishing…", "working");
      onState?.("working");
    } else {
      setStepState(lastIdx, "stopped");
    }

    if (av) {
      setState(av, "active");
      if (choice === "yes") pulse(av);
    }

    if (slot) {
      slot.innerHTML =
        `<div class="toast" role="status" data-choice="${choice === "yes" ? "yes" : "no"}">` +
        `<span class="toast-msg"><i class="toast-dot" aria-hidden="true"></i>${choice === "yes" ? "Approved" : "Stopped"}</span>` +
        `<button type="button" data-undo>Undo</button></div>`;
      slot.hidden = false;
    }
    if (phAsk) phAsk.hidden = true;

    for (const l of room[choice] || []) {
      if (my !== token) return;
      if (l[0] === "work") {
        working(l[1]);
        await wait(still.matches ? 0 : 750);
        if (my !== token) return;
        continue;
      }
      working("");
      feed.append(bubble(l));
      feed.scrollTop = feed.scrollHeight;
    }

    working("");
    setStepState(lastIdx, choice === "yes" ? "done" : "stopped");
    showDoneCards(id, choice);
    onDone?.(choice, quiet);

    if (fromAutoplay && autoplay && !still.matches && !userInteracted) {
      await wait(3400);
      if (my !== token || userInteracted) return;
      const nextRoom = cycleOrder[(cycleOrder.indexOf(id) + 1) % cycleOrder.length];
      answered = {};
      played[nextRoom] = false;
      play(nextRoom, true, { allowCycle: true });
    }
  }

  function undo(quiet) {
    const id = current;
    delete answered[id];
    setNeeds(1);
    if (played[id]) play(id, false, { allowCycle: false });
    if (!quiet) onUndo?.();
  }

  function replay() {
    userInteracted = true;
    delete answered[current];
    setNeeds(ROOMS[current]?.ask ? 1 : 0);
    play(current, true, { allowCycle: false });
  }

  const onActionClick = (e) => {
    const r = e.target.closest("[data-room]");
    if (r) {
      userInteracted = true;
      if (r.dataset.room !== current) play(r.dataset.room, false, { allowCycle: false });
      return;
    }
    const a = e.target.closest("[data-answer]");
    if (a && !answered[current]) {
      userInteracted = true;
      answer(a.dataset.answer);
      return;
    }
    if (e.target.closest("[data-undo]")) {
      userInteracted = true;
      undo();
    }
  };

  root.addEventListener("click", onActionClick);
  phoneRoot?.addEventListener("click", onActionClick);

  const startDemo = () => play("lisbon", true, { allowCycle: autoplay });
  startDemo();

  function selectRoom(id) {
    if (!ROOMS[id]) return;
    userInteracted = true;
    if (id !== current || !played[id]) play(id, false, { allowCycle: false });
  }

  return {
    play,
    selectRoom,
    replay,
    answer: (a) => {
      if (!answered[current]) answer(a, true);
    },
    undo: () => {
      if (answered[current]) undo(true);
    },
    get answered() {
      return answered[current] || null;
    },
  };
}

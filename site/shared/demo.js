// Working model of the OpenSecond desktop & synced mobile apps: rooms, live Second Brain recall,
// live plan checklist ticks, Presence Orb states, and synced approval card ("Approve" / "Stop").
// Respects prefers-reduced-motion and stops auto-cycling immediately on any user interaction.
import { mount, setState, pulse } from "./orb.js?v=c9b3e174a2";

const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const wait = (ms) => new Promise((r) => setTimeout(r, still.matches ? 0 : ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export const ROOMS = {
  nyc: {
    name: "NYC trip",
    hint: "Flights · Chrome",
    dot: "#FF9500",
    prompt: "Book New York for Tuesday.",
    brain: [
      { tag: "PREF", label: "Morning nonstop, aisle", score: "0.96", state: "active" },
      { tag: "CALENDAR", label: "Free before 2 PM EST", score: "0.91", state: "active" },
      { tag: "OPEN LOOP", label: "Hotel held in SoHo", score: "0.89", state: "active" },
    ],
    brainFoot: "3 nodes recalled · 14 ms",
    plan: [
      "Search nonstop flights to JFK in Chrome",
      "Apply morning & aisle seat prefs",
      "Fill checkout details",
      "Wait for your OK before paying",
    ],
    script: [
      ["you", "Book New York for Tuesday."],
      ["work", "Searching nonstop flights to JFK in Chrome"],
      ["work", "Applying morning & aisle seat preferences"],
      ["work", "Filling checkout details"],
      ["agent", "Found the 8:15 AM nonstop to JFK for $248 with an aisle seat. Everything is filled in."],
    ],
    ask: {
      q: "Book 8:15 AM nonstop to JFK for $248?",
      d: "Pays with your saved card in Chrome. Synced to your phone.",
    },
    yes: [
      ["work", "Completing booking & saving confirmation"],
      ["agent", "Booked. Confirmation is in your inbox and synced to your phone."],
    ],
    no: [["agent", "Left unbooked. The itinerary stays saved in this room."]],
  },
  alex: {
    name: "Reply to Alex",
    hint: "Slack · Local memory",
    dot: "#38BDF8",
    prompt: "Prep my reply to Alex.",
    brain: [
      { tag: "PERSON", label: "Waiting on Q1 scope (Slack)", score: "0.95", state: "active" },
      { tag: "REVISED", del: "$12k", label: "$18k", note: "updated 2d ago", score: "0.98", state: "revised" },
      { tag: "STYLE", label: "Short plain text, no bullets", score: "0.94", state: "active" },
    ],
    brainFoot: "1 fact revised · 11 ms",
    plan: [
      "Read Alex's Slack DM locally",
      "Pull revised $18k Q1 scope",
      "Draft reply in your voice",
      "Wait for your OK before sending",
    ],
    script: [
      ["you", "Prep my reply to Alex."],
      ["work", "Reading Alex's Slack DM locally"],
      ["work", "Pulling revised $18k Q1 scope"],
      ["work", "Drafting reply in your voice"],
      ["agent", "Alex asked if the revised Q1 scope is ready. Drafted a short reply using the updated $18k figure."],
    ],
    ask: {
      q: "Send Slack DM to Alex?",
      d: "“Hey Alex — updated Q1 scope is $18k, sending the doc over now.”",
    },
    yes: [
      ["work", "Sending approved Slack DM to Alex"],
      ["agent", "Sent to Alex on Slack and marked the Q1 scope loop resolved."],
    ],
    no: [["agent", "Draft kept in this room — nothing was sent on Slack."]],
  },
  morning: {
    name: "Morning brief",
    hint: "Proactive wake · 8:30 AM EST",
    dot: "#34C759",
    prompt: "Proactive wake · 8:30 AM EST · Scored 42 overnight events.",
    brain: [
      { tag: "WAKE", label: "Stripe key expires in 3h", score: "0.94", state: "wake" },
      { tag: "LOOP", label: "Maya waiting on investor update", note: "draft ready", score: "0.88", state: "active" },
      { tag: "DECAYED", label: "Promo newsletter thread", score: "0.14", state: "decayed" },
    ],
    brainFoot: "2 surfaced · 40 filtered",
    plan: [
      "Score 42 overnight events locally",
      "Draft Maya's investor update",
      "Filter low-salience noise",
    ],
    script: [
      ["meta", "Proactive wake · 8:30 AM EST · This Mac (Local)"],
      ["work", "Scoring 42 overnight events locally"],
      ["work", "Drafting Maya's investor update"],
      ["work", "Filtering low-salience noise"],
      ["agent", "Morning. Two things need you: your Stripe webhook key expires in 3 hours, and Maya is waiting on the investor update (draft ready)."],
    ],
  },
  home: {
    name: "Home",
    hint: "Birthdays, bills, reminders",
    dot: "#AF52DE",
    prompt: "Remember Mom's birthday is March 3 and remind me a week before.",
    brain: [
      { tag: "PERSON", label: "Mom · Birthday March 3", score: "0.95", state: "active" },
      { tag: "REMINDER", label: "Trigger February 24", score: "0.90", state: "active" },
      { tag: "STORAGE", label: "Saved locally on disk", score: "1.00", state: "active" },
    ],
    brainFoot: "Saved to memory.sqlite",
    plan: [
      "Save date to local Markdown memory",
      "Schedule reminder for February 24",
      "Keep private on your own machine",
    ],
    script: [
      ["you", "Remember that Mom's birthday is March 3, and remind me a week before."],
      ["work", "Saving a fact to local memory"],
      ["agent", "Saved locally. I'll remind you on February 24 with gift ideas if you want them."],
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

  // Live Second Brain memory inspector
  const brainRoot = root.querySelector("[data-brain]");
  const brainList = brainRoot?.querySelector("[data-brain-list]");
  const brainStatus = brainRoot?.querySelector("[data-brain-status]");
  const brainFoot = brainRoot?.querySelector("[data-brain-foot]");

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
  let current = "nyc";
  let answered = {}; // keyed by room id ("yes" | "no")
  let userInteracted = false;
  let planItems = [];
  let phonePlanItems = [];

  const cycleOrder = ["nyc", "alex"];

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

  const renderBrain = (room, litImmediately) => {
    if (!brainList) return;
    brainList.innerHTML = "";
    for (const n of room.brain || []) {
      const li = document.createElement("li");
      li.className = "brain-node";
      li.setAttribute("data-brain-item", "");
      li.dataset.nodeState = n.state || "active";
      li.dataset.lit = litImmediately ? "true" : "false";
      const noteHtml = n.note ? `<span class="bn-note">${esc(n.note)}</span>` : "";
      const valHtml = n.del
        ? `<del>${esc(n.del)}</del> <span class="bn-arr" aria-hidden="true">→</span> <b>${esc(n.label)}</b>`
        : `${esc(n.label)}`;
      li.innerHTML =
        `<div class="bn-top"><span class="bn-tag">${esc(n.tag)}</span><span class="bn-score">${esc(n.score)}</span></div>` +
        `<p class="bn-val">${valHtml}${noteHtml}</p>`;
      brainList.append(li);
    }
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
    const myAnswer = room.ask ? answered[id] : null;
    const quick = still.matches || (played[id] && !fresh);
    renderPhonePlan(room.plan || []);
    renderBrain(room, quick);
    if (brainStatus) brainStatus.textContent = quick ? "Calculated" : "Calculating…";
    if (brainFoot) brainFoot.textContent = room.brainFoot || "";
    working("");
    setPhoneBadge(room.ask ? "Watching" : "Active", "working");
    onState?.("active");

    const lines = room.script.concat(myAnswer && room[myAnswer] ? room[myAnswer] : []);
    let planAdded = false;
    let brainLit = quick;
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
        if (!brainLit && brainList) {
          brainLit = true;
          const items = [...brainList.querySelectorAll("[data-brain-item]")];
          for (const item of items) {
            if (my !== token) return;
            item.dataset.lit = "true";
            await wait(85);
          }
          if (my !== token) return;
          if (brainStatus) brainStatus.textContent = "Calculated";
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

  const startDemo = () => play("nyc", true, { allowCycle: autoplay });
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

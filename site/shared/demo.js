// The home page's one example card: three scenes (a flight to book, a message to send, a morning check), each one
// request, one plain reply, what Second remembered, and one OK. index.html ships the Flights scene already drawn, so the
// card reads without JavaScript; this script swaps scenes on a tab and settles an answer in place. Every word is an
// everyday one on purpose: the card should read in three seconds.
const NB = " ";

export const SCENES = {
  flights: {
    you: "Book New York for Tuesday.",
    reply: `Found the 8:15${NB}AM nonstop to JFK — aisle seat, $248.`,
    memory: `aisle seat · free before 2${NB}PM · SoHo hotel`,
    no: "Cancel",
    yes: "Approve $248",
    done: { yes: "Booked. The confirmation is in your inbox.", no: "Not booked. Nothing was charged." },
  },
  messages: {
    you: "Tell Alex the new budget works.",
    reply: "Drafted: “Hi Alex, $18k works for us. I’ll sign today.”",
    memory: "budget is now $18k · Alex is on Slack · you keep it short",
    no: "Cancel",
    yes: "Send reply",
    done: { yes: "Sent to Alex on Slack.", no: "Kept as a draft. Nothing was sent." },
  },
  morning: {
    you: "What’s on today?",
    reply: `Your Toronto call moved to 11${NB}AM, and your notes for Maya are drafted.`,
    memory: "Toronto call moved · Maya needs notes by Thursday",
    no: "Not now",
    yes: "Send notes",
    done: { yes: "Sent to Maya on Slack.", no: "Saved for later. Nothing was sent." },
  },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(className, text, answer) {
  const b = el("button", className, text);
  b.type = "button";
  b.dataset.answer = answer;
  return b;
}

function mark(choice) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "act-mark");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", choice === "yes" ? "m3.5 8.5 3 3 6-7" : "M4.5 4.5l7 7M11.5 4.5l-7 7");
  svg.append(path);
  return svg;
}

export function demo(root) {
  if (!root) return null;
  const body = root.querySelector("[data-card-body]");
  const you = root.querySelector("[data-you]");
  const reply = root.querySelector("[data-reply]");
  const memory = root.querySelector("[data-memory]");
  const act = root.querySelector("[data-card-act]");
  const tabs = [...root.querySelectorAll("[data-scene-tab]")];
  const answers = {};
  let current = root.dataset.scene || "flights";

  function drawAct(scene, answer) {
    if (!act) return;
    if (answer) {
      const line = el("p", "act-done");
      line.append(mark(answer), el("span", null, scene.done[answer]));
      act.replaceChildren(line);
      act.setAttribute("role", "status");
      return;
    }
    act.removeAttribute("role");
    const buttons = el("span", "act-b");
    buttons.append(button("btn-ghost", scene.no, "no"), button("btn-solid", scene.yes, "yes"));
    act.replaceChildren(el("span", "act-note", "Also on your phone"), buttons);
  }

  function show(id) {
    const scene = SCENES[id];
    if (!scene) return;
    current = id;
    root.dataset.scene = id;
    for (const tab of tabs) tab.setAttribute("aria-selected", tab.dataset.sceneTab === id ? "true" : "false");
    if (you) you.textContent = scene.you;
    if (reply) reply.textContent = scene.reply;
    if (memory) memory.textContent = scene.memory;
    drawAct(scene, answers[id]);
    // A short settle-in on each change, which reduced motion turns off in app.css.
    for (const node of [body, act]) {
      node?.classList.remove("is-new");
      void node?.offsetWidth;
      node?.classList.add("is-new");
    }
  }

  root.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const tab = target?.closest("[data-scene-tab]");
    if (tab) {
      if (tab.dataset.sceneTab !== current) show(tab.dataset.sceneTab);
      return;
    }
    const answer = target?.closest("[data-answer]");
    if (answer && !answers[current]) {
      answers[current] = answer.dataset.answer === "yes" ? "yes" : "no";
      drawAct(SCENES[current], answers[current]);
    }
  });

  // Arrow keys move between the example tabs, as in any tab list.
  root.querySelector("[role=tablist]")?.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const i = tabs.findIndex((t) => t.dataset.sceneTab === current);
    const next = tabs[(i + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    show(next.dataset.sceneTab);
  });

  return { show, get current() { return current; } };
}

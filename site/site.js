import "./shared/reveal.js?v=750095d271";
import "./shared/copy.js?v=750095d271";
import "./shared/download.js?v=750095d271";
import { mountAll, pulse, setState } from "./shared/orb.js?v=750095d271";
import { demo } from "./shared/demo.js?v=750095d271";
import { mountPlugins } from "./shared/plugins.js?v=750095d271";

mountAll();

const app = document.querySelector("[data-demo]");
const phone = document.querySelector("[data-phone-demo]");
const me = app?.querySelector("[data-me-status]");
const replayBtn = document.querySelector("[data-demo-replay]");
const pill = document.querySelector("[data-presence-pill]");
const pillOrb = pill?.querySelector("[data-orb]");
const pillLabel = pill?.querySelector("[data-presence-label]");

const PRESENCE_TEXT = {
  active: "Active",
  working: "Working…",
  needs: "Needs you",
  done: "Done",
};

function syncPresence(state) {
  const key = PRESENCE_TEXT[state] ? state : "active";
  if (pill) pill.dataset.state = key;
  if (pillLabel) pillLabel.textContent = PRESENCE_TEXT[key];
  if (pillOrb) setState(pillOrb, key);
}

pill?.addEventListener("click", () => {
  if (pillOrb) pulse(pillOrb);
});

const heroDemo = demo(app, {
  phoneRoot: phone,
  fast: true,
  autoplay: true,
  onWork: (on) => {
    if (me) me.textContent = on ? "Working…" : "Active";
    app?.toggleAttribute("data-working", on);
  },
  onState: (state) => {
    syncPresence(state);
    if (me && state === "needs") me.textContent = "Needs you";
  },
  onDone: (choice) => {
    if (me) me.textContent = choice === "yes" ? "Active" : "Paused";
    if (choice === "yes" && pillOrb) pulse(pillOrb);
  },
  onUndo: () => {
    syncPresence("needs");
    if (me) me.textContent = "Needs you";
  },
});

replayBtn?.addEventListener("click", () => {
  heroDemo?.replay();
});

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) {
    mobileNav.open = false;
  }
});

mountPlugins();

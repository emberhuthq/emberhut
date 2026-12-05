import "./shared/reveal.js?v=26c0f0b755";
import "./shared/copy.js?v=26c0f0b755";
import "./shared/download.js?v=26c0f0b755";
import { mountAll, hop, rest } from "./shared/ember.js?v=26c0f0b755";
import { demo } from "./shared/demo.js?v=26c0f0b755";
import { mountPlugins } from "./shared/plugins.js?v=26c0f0b755";

mountAll();

const perch = document.querySelector(".perch-ember");
perch?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    hop(perch);
  }
});

const app = document.querySelector("[data-demo]");
const phone = document.querySelector("[data-phone-demo]");
const me = app?.querySelector("[data-me-status]");
const replayBtn = document.querySelector("[data-demo-replay]");

const heroDemo = demo(app, {
  phoneRoot: phone,
  fast: true,
  autoplay: true,
  onWork: (on) => {
    if (me) me.textContent = on ? "Working…" : "Watching";
    app?.toggleAttribute("data-working", on);
  },
  onAsk: () => {
    if (perch) rest(perch, "ooh");
  },
  onDone: (a) => {
    if (!perch) return;
    rest(perch, "calm");
    if (a === "yes") hop(perch);
  },
  onUndo: () => {
    if (perch) rest(perch, "ooh");
  },
});

replayBtn?.addEventListener("click", () => {
  heroDemo?.replay();
});

mountPlugins();

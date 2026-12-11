import "./shared/reveal.js?v=18758008fc";
import "./shared/copy.js?v=18758008fc";
import "./shared/download.js?v=18758008fc";
import { mountAll, pulse, setState } from "./shared/orb.js?v=18758008fc";
import { demo } from "./shared/demo.js?v=18758008fc";
import { mountPlugins } from "./shared/plugins.js?v=18758008fc";

mountAll();

// The presence pill says whether Second is working right now; the sign-off itself lives in the workspace and on the phone.
const pill = document.querySelector("[data-presence-pill]");
const pillOrb = pill?.querySelector("[data-orb]");
const pillLabel = pill?.querySelector("[data-presence-label]");
const PRESENCE = { active: "Active", working: "Working" };

function presence(state) {
  const key = PRESENCE[state] ? state : "active";
  if (pill) {
    pill.dataset.state = key;
    pill.setAttribute("aria-label", `Second is ${PRESENCE[key].toLowerCase()}`);
  }
  if (pillLabel) pillLabel.textContent = PRESENCE[key];
  if (pillOrb) setState(pillOrb, key);
}

pill?.addEventListener("click", () => pulse(pillOrb));

demo(document.querySelector("[data-demo]"), {
  stage: document.querySelector("[data-stage]"),
  phone: document.querySelector("[data-phone-demo]"),
  onPresence: presence,
  onApproved: () => pulse(pillOrb),
});

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) mobileNav.open = false;
});

mountPlugins();

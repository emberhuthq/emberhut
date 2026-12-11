// Direction 4 Companion Presence Orb: mounts [data-orb] elements, tracks pointer specular glint for [data-look],
// and updates ambient state across hero, showcase pill, sidebar, and chat avatars.
const ORB_IMG = new URL("brand/orb.png", import.meta.url).pathname;
const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

export function mount(el) {
  if (!el || el.dataset.ready) return el;
  el.dataset.ready = "1";
  el.classList.add("orb");
  if (el.dataset.orb === "mini") el.classList.add("is-mini");
  el.innerHTML =
    `<span class="orb-aura" aria-hidden="true"></span>` +
    `<span class="orb-core" aria-hidden="true">` +
    `<img class="orb-img" src="${ORB_IMG}" alt="" width="256" height="256" decoding="async">` +
    `<span class="orb-glint"></span>` +
    `</span>` +
    `<span class="orb-ring" aria-hidden="true"></span>`;
  if (el.dataset.tap !== "off" && el.dataset.orb !== "mini") {
    el.addEventListener("click", () => pulse(el));
  }
  return el;
}

export function pulse(el) {
  if (!el) return;
  if (still.matches) return;
  el.classList.remove("is-pulsing");
  void el.offsetWidth;
  el.classList.add("is-pulsing");
  clearTimeout(el._pulseT);
  el._pulseT = setTimeout(() => el.classList.remove("is-pulsing"), 720);
}

export function setState(el, state) {
  if (!el) return;
  el.classList.toggle("is-busy", state === "working");
  if (state) el.dataset.mood = state;
  else delete el.dataset.mood;
}

let raf = 0;
let px = 0;
let py = 0;
function updateGlint() {
  raf = 0;
  for (const el of document.querySelectorAll(".orb[data-look]")) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    const dx = px - (r.left + r.width / 2);
    const dy = py - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / 420);
    el.style.setProperty("--lx", ((dx / d) * k).toFixed(3));
    el.style.setProperty("--ly", ((dy / d) * k).toFixed(3));
  }
}

if (!still.matches && typeof addEventListener === "function") {
  addEventListener("pointermove", (e) => {
    px = e.clientX;
    py = e.clientY;
    if (!raf) raf = requestAnimationFrame(updateGlint);
  }, { passive: true });
}

export function mountAll(root = document) {
  root.querySelectorAll("[data-orb]").forEach(mount);
}

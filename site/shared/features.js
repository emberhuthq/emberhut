// The home page's feature showcase (index.html, shared/features.css): five tabs and one stage. Every scene is a short
// story told in CSS alone; this script only picks the scene, lets the hairline progress move on to the next one, and
// draws the hairlines that join boxes inside a scene. Those are measured from the boxes themselves, so they meet them
// exactly at any width. The progress waits while the showcase is off screen, hovered or focused, a click makes the
// visitor's choice stick, and with reduced motion nothing moves on by itself.
const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const GAP = 6;

// An element's box inside `root`, from layout alone: transforms that are still settling in don't move the lines.
function box(el, root) {
  let x = 0;
  let y = 0;
  for (let n = el; n && n !== root; n = n.offsetParent) {
    x += n.offsetLeft;
    y += n.offsetTop;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** A calm curve from box a to box b: across when b sits to the right, down when it sits below. */
export function linkPath(a, b) {
  if (b.x >= a.x + a.w) {
    const x1 = a.x + a.w + GAP;
    const y1 = a.y + a.h / 2;
    const x2 = b.x - GAP;
    const y2 = b.y + b.h / 2;
    const mx = (x1 + x2) / 2;
    return `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
  }
  if (b.y >= a.y + a.h) {
    const x1 = a.x + a.w / 2;
    const y1 = a.y + a.h + GAP;
    const x2 = b.x + b.w / 2;
    const y2 = b.y - GAP;
    const my = (y1 + y2) / 2;
    return `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
  }
  return `M${a.x + a.w / 2} ${a.y + a.h / 2}L${b.x + b.w / 2} ${b.y + b.h / 2}`;
}

function drawLinks(scene) {
  const sc = scene?.querySelector(".sc");
  const svg = sc?.querySelector(".links");
  if (!svg) return;
  const w = sc.offsetWidth;
  const h = sc.offsetHeight;
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  for (const path of svg.querySelectorAll("path[data-link]")) {
    const [from, to] = path.dataset.link.split(" ");
    const a = sc.querySelector(`[data-node="${from}"]`);
    const b = sc.querySelector(`[data-node="${to}"]`);
    if (a && b) path.setAttribute("d", linkPath(box(a, sc), box(b, sc)));
  }
}

export function mountShowcase(root = typeof document !== "undefined" ? document.querySelector("[data-show]") : null) {
  if (!root) return null;
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  if (!tabs.length) return null;
  const panels = new Map(tabs.map((tab) => [tab.dataset.feat, document.getElementById(tab.getAttribute("aria-controls"))]));
  const desc = root.querySelector("[data-show-desc]");
  const stage = root.querySelector("[data-stage]");
  let current = (tabs.find((tab) => tab.getAttribute("aria-selected") === "true") || tabs[0]).dataset.feat;
  let visible = false;

  function show(id, { replay = false, focus = false } = {}) {
    if (!panels.has(id)) return;
    current = id;
    for (const tab of tabs) {
      const on = tab.dataset.feat === id;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    }
    for (const [key, panel] of panels) {
      if (!panel) continue;
      if (key === id && replay) {
        // Showing a scene again starts its story over.
        panel.hidden = true;
        void panel.offsetWidth;
      }
      panel.hidden = key !== id;
    }
    if (desc) desc.textContent = tabs.find((tab) => tab.dataset.feat === id)?.querySelector(".feat-d")?.textContent.trim() || "";
    drawLinks(panels.get(id));
  }

  // The progress only runs while the showcase is on screen and motion is welcome.
  const live = () => root.classList.toggle("is-live", visible && !still.matches);
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      for (const entry of entries) visible = entry.isIntersecting;
      live();
    }, { threshold: 0.35 }).observe(root);
  } else {
    visible = true;
    live();
  }
  still.addEventListener?.("change", live);

  // When the chosen row's progress line fills, the next feature takes the stage.
  root.addEventListener("animationend", (event) => {
    if (!(event.target instanceof Element) || !event.target.classList.contains("feat-bar")) return;
    if (root.classList.contains("is-manual") || !root.classList.contains("is-live")) return;
    const i = tabs.findIndex((tab) => tab.dataset.feat === current);
    show(tabs[(i + 1) % tabs.length].dataset.feat);
  });

  // A click (or a key) means the visitor is choosing: their choice stays, and choosing it again replays it.
  root.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
    if (!tab || !root.contains(tab)) return;
    root.classList.add("is-manual");
    show(tab.dataset.feat, { replay: tab.dataset.feat === current });
  });
  root.querySelector('[role="tablist"]')?.addEventListener("keydown", (event) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next = null;
    const i = tabs.findIndex((tab) => tab.dataset.feat === current);
    if (event.key in keys) next = tabs[(i + keys[event.key] + tabs.length) % tabs.length];
    else if (event.key === "Home") next = tabs[0];
    else if (event.key === "End") next = tabs[tabs.length - 1];
    if (!next) return;
    event.preventDefault();
    root.classList.add("is-manual");
    show(next.dataset.feat, { focus: true });
  });

  // The hairlines follow the layout: a new width, or the fonts arriving, redraws them.
  if (typeof ResizeObserver === "function" && stage) {
    new ResizeObserver(() => drawLinks(panels.get(current))).observe(stage);
  }
  document.fonts?.ready.then(() => drawLinks(panels.get(current)));

  show(current);
  return {
    show: (id) => show(id),
    get current() {
      return current;
    },
  };
}

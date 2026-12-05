// Searchable Plugins & Connections Library backed by /plugins/catalog.json.
// All DOM is built via element/text APIs; icons are pure monochrome SVGs or unaltered brand logos.

const CATALOG_URL = "/plugins/catalog.json";

const ICON_PATHS = {
  mac: [
    ["rect", { x: "3", y: "4.5", width: "18", height: "12", rx: "2" }],
    ["path", { d: "M8.5 20h7M12 16.5V20" }],
  ],
  runners: [
    ["rect", { x: "3", y: "4", width: "18", height: "6.5", rx: "1.5" }],
    ["rect", { x: "3", y: "13.5", width: "18", height: "6.5", rx: "1.5" }],
    ["circle", { cx: "7", cy: "7.25", r: "1" }],
    ["circle", { cx: "7", cy: "16.75", r: "1" }],
  ],
  linear: [
    ["circle", { cx: "12", cy: "12", r: "8.5" }],
    ["path", { d: "m6.5 14.5 8-8M9 17.5l8.5-8.5" }],
  ],
  notion: [
    ["rect", { x: "4", y: "4", width: "16", height: "16", rx: "2.5" }],
    ["path", { d: "M8.5 16V8l7 8V8" }],
  ],
  filesystem: [
    ["path", { d: "M3.5 6.5a2 2 0 0 1 2-2H10l2 2h6.5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" }],
  ],
  postgres: [
    ["ellipse", { cx: "12", cy: "6.5", rx: "7", ry: "2.8" }],
    ["path", { d: "M5 6.5v5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-5" }],
    ["path", { d: "M5 11.5v5.5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-5.5" }],
  ],
  search: [
    ["circle", { cx: "11", cy: "11", r: "6.5" }],
    ["path", { d: "m16 16 4.5 4.5" }],
  ],
  memory: [
    ["circle", { cx: "6.5", cy: "7", r: "2.3" }],
    ["circle", { cx: "17.5", cy: "7", r: "2.3" }],
    ["circle", { cx: "12", cy: "17.5", r: "2.3" }],
    ["path", { d: "M8.6 8.1 15.4 8.1M7.7 9.1l3.2 6.4M16.3 9.1l-3.2 6.4" }],
  ],
};

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null && v !== false) el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const k of kids.flat()) {
    if (k != null && k !== false) el.append(k);
  }
  return el;
}

function makeSvg(iconKey) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const shapes = ICON_PATHS[iconKey] || ICON_PATHS.search;
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (tag === "circle" && attrs.r === "1") {
      node.setAttribute("fill", "currentColor");
      node.setAttribute("stroke", "none");
    }
    svg.append(node);
  }
  return svg;
}

function buildLogo(item) {
  const wrap = h("span", { class: "plugin-logo", "aria-hidden": "true" });
  if (item.logo && item.logoDark) {
    wrap.append(
      h(
        "span",
        { class: "gh-mark" },
        h("img", { class: "on-light", src: item.logo, width: 32, height: 32, alt: "", loading: "lazy" }),
        h("img", { class: "on-dark", src: item.logoDark, width: 32, height: 32, alt: "", loading: "lazy" }),
      ),
    );
  } else if (item.logo) {
    wrap.append(h("img", { src: item.logo, width: 32, height: 32, alt: "", loading: "lazy" }));
  } else {
    wrap.classList.add("is-glyph");
    wrap.append(makeSvg(item.icon));
  }
  return wrap;
}

function safeDeepLink(item) {
  if (typeof item.deepLink === "string" && item.deepLink.startsWith("emberhut://plugin/")) {
    return item.deepLink;
  }
  return `emberhut://plugin/${encodeURIComponent(item.id)}`;
}

/** Pure filter & relevance sort for catalog items. */
export function filterPlugins(items, { query = "", kind = "all" } = {}) {
  const list = Array.isArray(items) ? items : [];
  const byKind = kind === "builtin" || kind === "mcp" ? list.filter((it) => it && it.kind === kind) : list.slice();
  const q = String(query || "").trim().toLowerCase();
  if (!q) return byKind;

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored = [];
  byKind.forEach((item, index) => {
    const kws = Array.isArray(item.keywords) ? item.keywords.map((k) => String(k).toLowerCase()) : [];
    const fields = [
      item.id,
      item.name,
      item.category,
      item.kind,
      item.tagline,
      item.description,
      item.setup,
      ...kws,
    ]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase());

    const matches = tokens.every((tok) => fields.some((f) => f.includes(tok)));
    if (!matches) return;

    const idLower = String(item.id || "").toLowerCase();
    const nameLower = String(item.name || "").toLowerCase();
    let rank = 3;
    if (idLower === q || nameLower === q) rank = 0;
    else if (idLower.startsWith(q) || nameLower.startsWith(q)) rank = 1;
    else if (kws.some((k) => k === q || k.startsWith(q))) rank = 2;

    scored.push({ item, index, rank });
  });

  scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return scored.map((entry) => entry.item);
}

function renderCard(item) {
  const isBuiltin = item.kind === "builtin";
  const kindLabel = isBuiltin ? "Built-in" : "MCP";
  const badgeCls = isBuiltin ? "plugin-kind is-builtin" : "plugin-kind is-mcp";
  const actionLabel = item.actionLabel || (isBuiltin ? "Connect" : "Open in Emberhut");
  const deepLink = safeDeepLink(item);

  return h(
    "li",
    {
      class: "plugin-card",
      "data-plugin-id": item.id,
      "data-plugin-kind": item.kind,
    },
    h(
      "div",
      { class: "plugin-top" },
      buildLogo(item),
      h(
        "div",
        { class: "plugin-title-wrap" },
        h(
          "div",
          { class: "plugin-title-row" },
          h("h3", {}, item.name),
          h("span", { class: badgeCls }, kindLabel),
        ),
        h("p", { class: "plugin-tagline" }, item.tagline),
      ),
    ),
    h("p", { class: "plugin-desc" }, item.description),
    h(
      "div",
      { class: "plugin-foot" },
      h("span", { class: "plugin-setup" }, item.setup),
      h(
        "div",
        { class: "plugin-actions" },
        h("a", { class: "plugin-cta", href: deepLink, "aria-label": `${actionLabel}: ${item.name} in Emberhut` }, actionLabel),
        h(
          "a",
          {
            class: "plugin-fallback",
            href: "/download/",
            title: "Need the desktop app first? Download Emberhut",
          },
          "Get app",
        ),
      ),
    ),
  );
}

export async function mountPlugins(root = typeof document !== "undefined" ? document.querySelector("[data-plugins]") : null) {
  if (!root) return null;
  const grid = root.querySelector("[data-plugins-grid]");
  const search = root.querySelector("[data-plugin-search]");
  const clearBtn = root.querySelector("[data-plugin-clear]");
  const emptyClearBtn = root.querySelector("[data-plugin-empty-clear]");
  const emptyBox = root.querySelector("[data-plugin-empty]");
  const status = root.querySelector("[data-plugin-status]");
  const tabs = [...root.querySelectorAll("[data-plugin-tab]")];
  if (!grid) return null;

  let items = [];
  let activeKind = "all";
  let query = search?.value || "";

  const updateCounts = () => {
    const counts = {
      all: items.length,
      builtin: items.filter((it) => it.kind === "builtin").length,
      mcp: items.filter((it) => it.kind === "mcp").length,
    };
    for (const [k, n] of Object.entries(counts)) {
      const el = root.querySelector(`[data-count="${k}"]`);
      if (el) el.textContent = String(n);
    }
  };

  const updateStatus = (shown) => {
    if (!status) return;
    const trimmed = query.trim();
    if (trimmed) {
      status.textContent =
        shown.length === 1
          ? `1 match for “${trimmed}”`
          : `${shown.length} matches for “${trimmed}”`;
      return;
    }
    if (activeKind === "builtin") status.textContent = `Showing ${shown.length} built-in 1-click connections`;
    else if (activeKind === "mcp") status.textContent = `Showing ${shown.length} curated MCP plugins & custom server support`;
    else status.textContent = `Showing all ${shown.length} built-in connections & MCP plugins`;
  };

  const render = () => {
    const filtered = filterPlugins(items, { query, kind: activeKind });
    grid.replaceChildren(...filtered.map(renderCard));
    if (clearBtn) clearBtn.hidden = !query.trim();
    if (emptyBox) emptyBox.hidden = filtered.length > 0;
    updateStatus(filtered);
  };

  const setKind = (kind) => {
    activeKind = kind;
    for (const tab of tabs) {
      const selected = tab.dataset.pluginTab === kind;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
    }
    render();
  };

  const clearSearch = () => {
    query = "";
    if (search) {
      search.value = "";
      search.focus();
    }
    render();
  };

  search?.addEventListener("input", () => {
    query = search.value;
    render();
  });
  search?.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && search.value) {
      e.preventDefault();
      clearSearch();
    }
  });
  clearBtn?.addEventListener("click", clearSearch);
  emptyClearBtn?.addEventListener("click", () => {
    query = "";
    if (search) search.value = "";
    if (activeKind !== "all") setKind("all");
    else render();
    search?.focus();
  });
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      setKind(tab.dataset.pluginTab || "all");
    });
  }

  try {
    const res = await fetch(CATALOG_URL, { headers: { Accept: "application/json" }, credentials: "omit" });
    if (!res.ok) throw new Error(`Catalog answered ${res.status}`);
    const data = await res.json();
    items = Array.isArray(data?.items) ? data.items : [];
    updateCounts();
    render();
  } catch {
    if (status) {
      status.textContent = "Open Plugins & Connections in Emberhut or download the desktop app to browse all integrations.";
    }
    if (emptyBox) emptyBox.hidden = false;
  }

  return { filterPlugins, setKind, clearSearch };
}

// The docs' sidebar. A page in docs/ that isn't listed here still builds and is found by search; list it here to put
// it in the sidebar. `slug` is the file's path in docs/ without `.md`, after `docs/`.
import fs from "node:fs";
import path from "node:path";
import { DOCS_DIR } from "./src/lib/paths.mjs";

const exists = (slug) =>
  slug === "contributing" || [`${slug}.md`, `${slug}.mdx`, `${slug}/README.md`].some((f) => fs.existsSync(path.join(DOCS_DIR, f || "README.md")));
const page = (slug, label) => {
  if (!exists(slug)) {
    console.warn(`sidebar: docs/${slug || "README"}.md doesn't exist, so it's left out`);
    return [];
  }
  return [{ slug: slug ? `docs/${slug}` : "docs", ...(label ? { label } : {}) }];
};
const group = (label, items, extra = {}) => ({ label, ...extra, items: items.flat() });

export const sidebar = [
  group("Start here", [page("", "Overview"), page("getting-started", "Getting started"), page("install", "Install")]),
  group("Using Emberhut", [page("huts", "Huts and runners"), page("rooms", "Rooms"), page("tasks", "Tasks and plans"), page("memory", "Memory"), page("connections", "Connections")]),
  group("How it works", [
      page("architecture", "Architecture overview"),
      page("api", "The HTTP and SSE API"),
      page("connect", "How a client picks a route"),
      page("directory", "The account directory"),
      page("relay", "The relay protocol"),
      page("sealed", "Sealed sessions"),
      page("mac-helper", "The Mac helper"),
      page("switch-over", "Switching servers"),
  ]),
  group("Contributing", [page("contributing", "Contributing"), page("writing", "Writing docs and research"), page("releasing", "Releasing")]),
  { label: "Release notes", collapsed: true, items: [{ autogenerate: { directory: "docs/releases" } }] },
  { label: "Decisions (ADRs)", collapsed: true, items: [{ autogenerate: { directory: "docs/adr" } }] },
];

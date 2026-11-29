import path from "node:path";
import { getCollection, type CollectionEntry } from "astro:content";
import { RESEARCH_DIR, githubFor } from "./paths.mjs";

export type Post = CollectionEntry<"research">;

/** Published pieces, newest first. Drafts show only in `astro dev`. */
export async function posts(): Promise<Post[]> {
  const all = await getCollection("research", (p) => import.meta.env.DEV || !p.data.draft);
  return all.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export const authorName = (a: Post["data"]["authors"][number]) => (typeof a === "string" ? a : a.name);

export function authorList(p: Post): string {
  const names = p.data.authors.map(authorName);
  return names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export const fmtDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** A path in a piece's front matter (relative to its folder) to its page on GitHub; full URLs stay as they are. */
export function repoLink(p: Post, href: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/")) return href;
  return githubFor(path.join(RESEARCH_DIR, p.id, href));
}

/** A BibTeX entry for citing a piece. */
export function bibtex(p: Post, site: string): string {
  const key = `emberhut${p.data.date.getUTCFullYear()}${p.id.replace(/^\d{4}-\d{2}(-\d{2})?-/, "").replace(/[^a-z0-9]/gi, "")}`;
  return [
    `@misc{${key},`,
    `  title  = {${p.data.title}},`,
    `  author = {${p.data.authors.map(authorName).join(" and ")}},`,
    `  year   = {${p.data.date.getUTCFullYear()}},`,
    `  month  = {${p.data.date.toLocaleString("en", { month: "short", timeZone: "UTC" }).toLowerCase()}},`,
    `  url    = {${new URL(`/research/${p.id}/`, site)}}`,
    `}`,
  ].join("\n");
}

/**
 * "Propose a research piece": GitHub's editor with a new index.md in research/, its front matter filled in, so
 * saving it opens a pull request.
 */
export function proposeUrl(now = new Date()): string {
  const month = now.toISOString().slice(0, 7);
  const value = [
    "---",
    'title: "Your title"',
    `date: ${now.toISOString().slice(0, 10)}`,
    "authors:",
    "  - name: Your Name",
    "abstract: >-",
    "  One paragraph: the question, what you did, and what came out of it.",
    "draft: true",
    "---",
    "",
    "## The question",
    "",
    "## What we did",
    "",
    "## What we found",
    "",
    "## Limits",
    "",
  ].join("\n");
  const q = new URLSearchParams({ filename: `${month}-your-topic/index.md`, value });
  return `https://github.com/emberhuthq/emberhut/new/main/research?${q}`;
}

import fs from "node:fs";
import path from "node:path";
import { defineCollection } from "astro:content";
import { glob, type Loader } from "astro/loaders";
import { z } from "astro/zod";
import { docsSchema } from "@astrojs/starlight/schema";
import { DOCS_DIR, RESEARCH_DIR, ROOT, docsId } from "./lib/paths.mjs";

/** The first `# Heading` of a Markdown file: its title when the front matter has none. */
function h1(filePath: string | undefined): string | undefined {
  if (!filePath) return undefined;
  const src = fs.readFileSync(filePath, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
  return src.match(/^#\s+(.+?)\s*#*\s*$/m)?.[1]?.replace(/`/g, "");
}

/**
 * Every Markdown file in docs/, read where it is so it reads the same on GitHub, plus the contributing guide at the
 * root. A file needs no front matter: its first heading is its title.
 */
function repoDocs(): Loader {
  const withTitles = (ctx: Parameters<Loader["load"]>[0]) => ({
    ...ctx,
    parseData: async (p: { id: string; data: Record<string, unknown>; filePath?: string }) =>
      ctx.parseData({ ...p, data: { ...p.data, title: p.data.title ?? h1(p.filePath) ?? p.id } }),
  });
  const docs = glob({ base: DOCS_DIR, pattern: ["**/*.md", "**/*.mdx"], generateId: ({ entry }) => docsId(entry) });
  const contributing = glob({ base: ROOT, pattern: "CONTRIBUTING.md", generateId: () => "docs/contributing" });
  return {
    name: "opensecond-docs",
    load: async (ctx) => {
      await docs.load(withTitles(ctx) as never);
      // The root holds the whole repo: no watcher there, and only this entry is the second loader's to keep or drop.
      const own = new Set(["docs/contributing"]);
      const store = new Proxy(ctx.store, {
        get: (t, k) => {
          if (k === "keys") return () => [...t.keys()].filter((id) => own.has(id));
          const v = Reflect.get(t, k);
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
      await contributing.load({ ...withTitles(ctx), store, watcher: undefined } as never);
    },
  };
}

const researchSchema = z.object({
  title: z.string(),
  /** When it was published. Pieces are listed newest first. */
  date: z.coerce.date(),
  /** When it was last changed, if it was. */
  updated: z.coerce.date().optional(),
  authors: z.array(z.union([z.string(), z.object({ name: z.string(), url: z.url().optional() })])).min(1),
  /** One paragraph: the question, what was done, what came out. Shown on the index and at the top of the piece. */
  abstract: z.string(),
  /** A BibTeX file beside the piece (citations: [@key]). */
  bibliography: z.string().optional(),
  /** The script and the data behind the piece. */
  method: z
    .object({
      summary: z.string(),
      code: z.string().optional(),
      data: z.string().optional(),
      links: z.array(z.object({ label: z.string(), href: z.string() })).default([]),
    })
    .optional(),
  /** A template or an example, not a finding: the page says so in a banner. */
  template: z.boolean().default(false),
  /** Kept off the index, the feed and the sitemap. */
  draft: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
});

export const collections = {
  docs: defineCollection({ loader: repoDocs(), schema: docsSchema() }),
  research: defineCollection({
    loader: glob({ base: RESEARCH_DIR, pattern: "*/index.{md,mdx}", generateId: ({ entry }) => path.dirname(entry) }),
    schema: researchSchema,
  }),
  researchPages: defineCollection({
    loader: glob({ base: RESEARCH_DIR, pattern: ["about.md", "how-to-write.md"], generateId: ({ entry }) => entry.replace(/\.md$/, "") }),
    schema: z.object({ title: z.string().optional(), description: z.string().optional() }),
  }),
};

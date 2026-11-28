// emberhut.com: the hand-written pages in ../site, published as they are, with the docs (../docs, by Starlight) and
// the research (../research) built around them in the same paper. One build, one deploy: dist/.
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { unified } from "@astrojs/markdown-remark";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeMermaid from "rehype-mermaid";
import { remarkEmberhut } from "./src/plugins/remark-emberhut.mjs";
import { remarkMermaid, rehypeFigures, rehypeReferences } from "./src/plugins/rehype-emberhut.mjs";
import { emberhutSite } from "./src/plugins/site.mjs";
import { SITE_URL, siteVersion } from "./src/lib/paths.mjs";
import { sidebar } from "./sidebar.mjs";

const v = siteVersion();

export default defineConfig({
  site: SITE_URL,
  publicDir: "../site",
  trailingSlash: "always",
  build: { format: "directory" },
  markdown: {
    processor: unified({
      remarkPlugins: [remarkEmberhut, remarkMermaid, remarkMath],
      rehypePlugins: [
        [rehypeKatex, { strict: false, output: "htmlAndMathml" }],
        [rehypeMermaid, { strategy: "img-svg", dark: true, mermaidConfig: { fontFamily: "Helvetica, Arial, sans-serif", theme: "neutral" } }],
        rehypeFigures,
        rehypeReferences,
      ],
    }),
  },
  integrations: [
    starlight({
      title: "Emberhut by Symploc",
      titleDelimiter: "·",
      description: "Install, use and extend Emberhut, the open-source personal assistant you run yourself.",
      disable404Route: true,
      favicon: "/favicon.svg",
      editLink: { baseUrl: "https://github.com/emberhuthq/emberhut/edit/main/website/" },
      lastUpdated: true,
      pagination: true,
      credits: false,
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      sidebar,
      customCss: ["katex/dist/katex.min.css", "./src/styles/paper.css"],
      head: [
        { tag: "link", attrs: { rel: "stylesheet", href: `/shared/cbase.css?v=${v}` } },
        { tag: "link", attrs: { rel: "stylesheet", href: `/site.css?v=${v}` } },
        { tag: "meta", attrs: { name: "theme-color", content: "#f1e3cb" } },
        { tag: "meta", attrs: { property: "og:image", content: `${SITE_URL}/og.png` } },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: "/shared/brand/apple-touch-icon.png" } },
        { tag: "link", attrs: { rel: "alternate", type: "application/rss+xml", title: "Emberhut research", href: "/research/rss.xml" } },
      ],
      components: {
        Header: "./src/components/Header.astro",
        ThemeProvider: "./src/components/ThemeProvider.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
        Footer: "./src/components/Footer.astro",
        PageTitle: "./src/components/PageTitle.astro",
        MobileMenuFooter: "./src/components/MobileMenuFooter.astro",
      },
    }),
    emberhutSite(),
  ],
  vite: { build: { assetsInlineLimit: 0 } },
});

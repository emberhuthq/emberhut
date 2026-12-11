// opensecond.ai: the hand-written pages in ../site, published as they are, with the docs (../docs, by Starlight) and
// the research (../research) built around them in the same Warm Obsidian + Ember system. One build, one deploy: dist/.
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { unified } from "@astrojs/markdown-remark";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeMermaid from "rehype-mermaid";
import { remarkOpenSecond } from "./src/plugins/remark-opensecond.mjs";
import { remarkMermaid, rehypeFigures, rehypeReferences } from "./src/plugins/rehype-opensecond.mjs";
import { openSecondSite } from "./src/plugins/site.mjs";
import { REPO_URL, SITE_URL, siteVersion } from "./src/lib/paths.mjs";
import { sidebar } from "./sidebar.mjs";

const v = siteVersion();

// Mermaid diagrams: drawn twice at build time, for Warm Paper light mode and Warm Obsidian dark mode.
const mermaidFont = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const mermaidTheme = {
  light: {
    theme: "base",
    fontFamily: mermaidFont,
    themeVariables: {
      fontFamily: mermaidFont,
      fontSize: "15px",
      background: "#ffffff",
      primaryColor: "#f6f5f2",
      primaryBorderColor: "#d8d1c7",
      primaryTextColor: "#141210",
      secondaryColor: "#f4e3d7",
      tertiaryColor: "#faf8f4",
      lineColor: "#615a53",
      textColor: "#141210",
      noteBkgColor: "#f4e3d7",
      noteBorderColor: "#b85322",
      noteTextColor: "#141210",
      actorBkg: "#f6f5f2",
      actorBorder: "#d8d1c7",
      actorTextColor: "#141210",
      signalColor: "#342f2a",
      signalTextColor: "#141210",
    },
  },
  dark: {
    theme: "base",
    fontFamily: mermaidFont,
    themeVariables: {
      darkMode: true,
      fontFamily: mermaidFont,
      fontSize: "15px",
      background: "#151311",
      primaryColor: "#1e1b18",
      primaryBorderColor: "#332e29",
      primaryTextColor: "#faf6ee",
      secondaryColor: "#2b1d14",
      tertiaryColor: "#151311",
      lineColor: "#9e958b",
      textColor: "#faf6ee",
      noteBkgColor: "#2b1d14",
      noteBorderColor: "#eb9862",
      noteTextColor: "#faf6ee",
      actorBkg: "#1e1b18",
      actorBorder: "#332e29",
      actorTextColor: "#faf6ee",
      signalColor: "#ddd5c9",
      signalTextColor: "#faf6ee",
    },
  },
};

export default defineConfig({
  site: SITE_URL,
  publicDir: "../site",
  trailingSlash: "always",
  build: { format: "directory" },
  markdown: {
    processor: unified({
      remarkPlugins: [remarkOpenSecond, remarkMermaid, remarkMath],
      rehypePlugins: [
        [rehypeKatex, { strict: false, output: "htmlAndMathml" }],
        [rehypeMermaid, { strategy: "img-svg", mermaidConfig: mermaidTheme.light, dark: mermaidTheme.dark }],
        rehypeFigures,
        rehypeReferences,
      ],
    }),
  },
  integrations: [
    starlight({
      title: "OpenSecond",
      titleDelimiter: "·",
      description: "Install, use and extend OpenSecond, the open-source personal AI agent you run yourself.",
      disable404Route: true,
      favicon: "/favicon.svg",
      editLink: { baseUrl: `${REPO_URL}/edit/main/website/` },
      lastUpdated: true,
      pagination: true,
      credits: false,
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      sidebar,
      customCss: ["katex/dist/katex.min.css", "./src/styles/paper.css"],
      head: [
        { tag: "link", attrs: { rel: "stylesheet", href: `/shared/cbase.css?v=${v}` } },
        { tag: "link", attrs: { rel: "stylesheet", href: `/site.css?v=${v}` } },
        { tag: "meta", attrs: { name: "theme-color", content: "#0d0c0b" } },
        { tag: "meta", attrs: { property: "og:image", content: `${SITE_URL}/og.png` } },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: "/shared/brand/apple-touch-icon.png" } },
        { tag: "link", attrs: { rel: "alternate", type: "application/rss+xml", title: "OpenSecond research", href: "/research/rss.xml" } },
      ],
      components: {
        Header: "./src/components/Header.astro",
        ThemeProvider: "./src/components/ThemeProvider.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
        Footer: "./src/components/Footer.astro",
        PageTitle: "./src/components/PageTitle.astro",
        Sidebar: "./src/components/Sidebar.astro",
        EditLink: "./src/components/EditLink.astro",
        MobileMenuFooter: "./src/components/MobileMenuFooter.astro",
      },
    }),
    openSecondSite(),
  ],
  vite: { build: { assetsInlineLimit: 0 } },
});

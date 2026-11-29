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

// Mermaid diagrams in the site's paper: drawn twice at build time, for light and for dark paper.
const mermaidFont = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const mermaidPaper = {
  light: {
    theme: "base",
    fontFamily: mermaidFont,
    themeVariables: {
      fontFamily: mermaidFont,
      fontSize: "15px",
      background: "#fffaf2",
      primaryColor: "#f5ede0",
      primaryBorderColor: "#b9a58c",
      primaryTextColor: "#1d1712",
      secondaryColor: "#f7dcc8",
      tertiaryColor: "#fffaf2",
      lineColor: "#65574c",
      textColor: "#1d1712",
      noteBkgColor: "#f7dcc8",
      noteBorderColor: "#a8380a",
      noteTextColor: "#1d1712",
      actorBkg: "#f5ede0",
      actorBorder: "#b9a58c",
      actorTextColor: "#1d1712",
      signalColor: "#3b3029",
      signalTextColor: "#1d1712",
    },
  },
  dark: {
    theme: "base",
    fontFamily: mermaidFont,
    themeVariables: {
      darkMode: true,
      fontFamily: mermaidFont,
      fontSize: "15px",
      background: "#211b16",
      primaryColor: "#2c241d",
      primaryBorderColor: "#6b5a4a",
      primaryTextColor: "#f6eee5",
      secondaryColor: "#3a2215",
      tertiaryColor: "#211b16",
      lineColor: "#bdae9f",
      textColor: "#f6eee5",
      noteBkgColor: "#3a2215",
      noteBorderColor: "#ff9a5a",
      noteTextColor: "#f6eee5",
      actorBkg: "#2c241d",
      actorBorder: "#6b5a4a",
      actorTextColor: "#f6eee5",
      signalColor: "#e4d8cc",
      signalTextColor: "#f6eee5",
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
      remarkPlugins: [remarkEmberhut, remarkMermaid, remarkMath],
      rehypePlugins: [
        [rehypeKatex, { strict: false, output: "htmlAndMathml" }],
        [rehypeMermaid, { strategy: "img-svg", mermaidConfig: mermaidPaper.light, dark: mermaidPaper.dark }],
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
        Sidebar: "./src/components/Sidebar.astro",
        EditLink: "./src/components/EditLink.astro",
        MobileMenuFooter: "./src/components/MobileMenuFooter.astro",
      },
    }),
    emberhutSite(),
  ],
  vite: { build: { assetsInlineLimit: 0 } },
});

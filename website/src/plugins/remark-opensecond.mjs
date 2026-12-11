// The repo's Markdown, published as it reads on GitHub:
// - the first `# Heading` is the page's title (the page shows it once, above the text), so it's taken out of the body;
// - relative links to another doc, research piece or file in the repo point at its page on the site, or on GitHub.
import fs from "node:fs";
import path from "node:path";
import { visit } from "unist-util-visit";
import { githubFor, pageFor } from "../lib/paths.mjs";

export function remarkOpenSecond() {
  return (tree, file) => {
    const src = file.path;
    if (!src) return;
    const first = tree.children.findIndex((n) => n.type !== "yaml" && n.type !== "toml" && !(n.type === "html" && /^<!--/.test(n.value)));
    if (first >= 0 && tree.children[first].type === "heading" && tree.children[first].depth === 1) tree.children.splice(first, 1);

    // A figure drawn for dark paper too: `figure.svg` with `figure.dark.svg` beside it. Both go on the page; the theme
    // shows one.
    visit(tree, "image", (node, i, parent) => {
      if (!parent || i === undefined || /^([a-z][a-z0-9+.-]*:|\/)/i.test(node.url) || node.data?.hProperties?.dataTheme) return;
      const dark = node.url.replace(/(\.[a-z0-9]+)$/i, ".dark$1");
      if (dark === node.url || !fs.existsSync(path.resolve(path.dirname(src), decodeURI(dark)))) return;
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataTheme: "light" } };
      parent.children.splice(i + 1, 0, { type: "image", url: dark, alt: node.alt, title: null, data: { hProperties: { dataTheme: "dark" } } });
    });

    visit(tree, ["link", "definition"], (node) => {
      const url = node.url;
      if (!url || /^([a-z][a-z0-9+.-]*:|#|\/|\?)/i.test(url)) return;
      const [p, hash = ""] = url.split("#");
      if (!p) return;
      const abs = path.resolve(path.dirname(src), decodeURI(p));
      if (!fs.existsSync(abs)) {
        file.fail(`broken link: "${url}" points at ${path.relative(process.cwd(), abs)}, which doesn't exist`, node);
      }
      const page = pageFor(abs);
      node.url = (page ?? githubFor(abs)) + (hash ? `#${hash}` : "");
    });
  };
}

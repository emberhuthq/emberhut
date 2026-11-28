// The repo's Markdown, published as it reads on GitHub:
// - the first `# Heading` is the page's title (the page shows it once, above the text), so it's taken out of the body;
// - relative links to another doc, research piece or file in the repo point at its page on the site, or on GitHub.
import fs from "node:fs";
import path from "node:path";
import { visit } from "unist-util-visit";
import { githubFor, pageFor } from "../lib/paths.mjs";

export function remarkEmberhut() {
  return (tree, file) => {
    const src = file.path;
    if (!src) return;
    const first = tree.children.findIndex((n) => n.type !== "yaml" && n.type !== "toml" && !(n.type === "html" && /^<!--/.test(n.value)));
    if (first >= 0 && tree.children[first].type === "heading" && tree.children[first].depth === 1) tree.children.splice(first, 1);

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

---
description: How to add a page to the docs or a piece to the research, preview it, and get it on emberhut.com.
---

# Writing docs and research

The docs and the research are Markdown files in this repository. A pull request that adds or changes one gets a
preview link; merging it to `main` puts it on [emberhut.com](https://emberhut.com) a few minutes later. You never
touch the website's code to write.

| You write | It appears at |
| --- | --- |
| `docs/getting-started.md` | `emberhut.com/docs/getting-started/` |
| `docs/adr/0001-workspace-and-quality-bar.md` | `emberhut.com/docs/adr/0001-workspace-and-quality-bar/` |
| `docs/README.md` | `emberhut.com/docs/` |
| `research/2026-11-template/index.md` | `emberhut.com/research/2026-11-template/` |
| `research/about.md` | `emberhut.com/research/about/` |

## Add a doc

1. Make a file in `docs/`, named in lowercase words with dashes: `docs/sharing-an-agent.md`.
2. Start it with an optional description, then the title as the first heading:

   ```markdown
   ---
   description: One line on what the page is for. Search and link previews show it.
   ---

   # Sharing an agent

   One paragraph on what this page covers and who it's for.

   ## The first section
   ```

3. Put it in the sidebar: add a line to `website/sidebar.mjs`, in the group it belongs to.

   ```js
   page("sharing-an-agent", "Sharing an agent"),
   ```

   A page left out of the sidebar still builds, and search finds it.

That's all. The first `# Heading` is the page's title, so don't repeat it. The page reads the same on GitHub as on the
site.

### Front matter for docs

All of it is optional.

| Key | What it does |
| --- | --- |
| `description` | One line for search results and link previews. |
| `title` | The title, when it should differ from the first heading. |
| `draft: true` | Shows in `dev` only: left out of previews and the live site. |
| `tableOfContents: false` | Hides "On this page". |

### Linking

Link to another file the way GitHub does, by its path relative to the file you're writing. The site turns each link
into the right page:

```markdown
See [Memory](memory.md) and [ADR 0016](adr/0016-memory-and-recall.md#recall).
The server's settings are in [config.rs](../crates/emberhut-server/src/config.rs).
```

A link to a doc or a research piece goes to its page on the site; a link to anything else in the repository goes to
that file on GitHub. A link to a file that doesn't exist, or to a heading that isn't there, fails the build, so a
broken link never goes live.

### Writing well here

- Write what the code does today. Something that isn't built yet is "planned" or "coming soon", or it's left out.
- Short sentences, "you" for the reader, one idea per paragraph. Lists for steps, tables for options.
- A page about how something works links its decision record in `docs/adr/`.
- The repository is public: describe the project and its technical reasons only (see
  [Writing for a public repository](../CONTRIBUTING.md#writing-for-a-public-repository)).

## Add a research piece

1. Copy the template's folder and rename it, starting with the year and month:

   ```sh
   cp -r research/2026-11-template research/2027-01-recall-misses
   ```

   The folder's name is the piece's address: `emberhut.com/research/2027-01-recall-misses/`.

2. Edit the front matter at the top of `index.md`:

   ```yaml
   ---
   title: "When recall brings back the wrong thing"
   date: 2027-01-14
   authors:
     - name: Your Name
       url: https://github.com/your-name
   abstract: >-
     One paragraph: the question, what you did, what came out.
   bibliography: references.bib
   method:
     summary: >-
       What the script counts, from what, and what it leaves out.
     code: ./analysis.cs
     data: ./data/misses.csv
   tags: [memory]
   ---
   ```

3. Delete `template: true` (it shows the "Template" banner), write the text, and replace the template's script, data
   and figure with yours.

### Front matter for research

| Key | Needed | What it does |
| --- | --- | --- |
| `title` | yes | The title. |
| `date` | yes | The day it's published, `YYYY-MM-DD`. The research page lists pieces newest first. |
| `authors` | yes | A list of names, or of `name` and `url`. |
| `abstract` | yes | One paragraph, shown at the top, on the research page and in the RSS feed. |
| `bibliography` | no | A BibTeX file in the piece's folder, for citations. |
| `method` | no | The "Method and data" box: `summary`, and `code`, `data` and `links` (each `label` and `href`). Paths are relative to the piece's folder and link to GitHub. |
| `updated` | no | The day it last changed in a way a reader should know about. |
| `draft: true` | no | Shows in `dev` and nowhere else. |
| `template: true` | no | Marks a template: a banner says its numbers prove nothing. |
| `tags` | no | A few words, for the RSS feed. |

### Math

Inline math goes between single dollar signs, display math between double ones, in LaTeX (rendered by KaTeX):

```markdown
The median $\tilde{t}$ of $n$ calls, and its interval:

$$
\left[\, \tilde{t}^{*}_{(0.025B)},\ \tilde{t}^{*}_{(0.975B)} \,\right]
$$
```

### Diagrams

A code block in [Mermaid](https://mermaid.js.org/) becomes a drawing, for light and dark paper:

````markdown
```mermaid
sequenceDiagram
    Model->>Hut: call a tool
    Hut-->>Model: result
```
````

GitHub draws the same block in its own view of the file.

### Figures

An image alone in its paragraph, with a title in quotes, becomes a numbered figure with that caption:

```markdown
![What the image shows, for screen readers.](./figure-misses.svg "Recall misses by week, with 95% intervals.")
```

Keep figures in the piece's folder, made by its script, as SVG where you can (PNG is fine). A figure is shown as a
light print in both themes, so draw it for a light background. To give it a version for dark paper, put
`figure-misses.dark.svg` beside `figure-misses.svg`: the page shows the one that matches the reader's theme, as the
template's script does.

### Footnotes and citations

A footnote is `[^name]` in the text and `[^name]: The note.` at the end. A citation is `[@key]` for an entry in the
piece's BibTeX file: `[@efron1979bootstrap]`, or several, `[@yao2023react; @schick2023toolformer]`. Citations are
numbered in order, and the references are listed after the footnotes.

### Data from real use

Numbers from people's own use of Emberhut are published only in aggregate, never one person's data and nothing an
assistant saw or said. [About this research](../research/about.md) says exactly what that means. The script that
computed each number goes in the piece's folder; raw data that isn't aggregate stays out of the repository.

## Preview

Every pull request that touches `docs/`, `research/`, `site/`, `website/` or `CONTRIBUTING.md` gets a comment with a preview link, built
from the pull request's own commits, and the link updates on each push. Check the page there: the text, the sidebar,
the figures in light and dark paper (the footer's "Dark paper" button), and on a phone.

To preview on your own computer (Node 22.23.4 or newer, and pnpm):

```sh
pnpm --dir website install
pnpm --dir website exec playwright install chromium   # once: Mermaid diagrams are drawn with it
pnpm --dir website dev                                # http://localhost:4321/docs/ and /research/
```

`pnpm --dir website build` builds the whole site into `website/dist/` and fails on a broken link, as the pull
request's check does.

## Publish

Merge the pull request. Every push to `main` that touches the site builds it and publishes it to emberhut.com, docs,
research, feed, search and all.

## See also

- [Contributing](../CONTRIBUTING.md): the rest of how changes land.
- [About this research](../research/about.md): what the research studies and how it handles data.
- [The template piece](../research/2026-11-template/index.md) and [its source](https://github.com/emberhuthq/emberhut/tree/main/research/2026-11-template).

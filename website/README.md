# website

Builds [emberhut.com](https://emberhut.com): the hand-written pages in [`site/`](../site/README.md), published as
they are, with the docs and the research built around them in the same paper look. It's
[Astro](https://astro.build) with [Starlight](https://starlight.astro.build) for the docs.

| Source | Published at | Built by |
| --- | --- | --- |
| `site/` | `/`, `/download/`, `/privacy/`, … | copied as it is (Astro's `publicDir`) |
| `docs/**/*.md`, `CONTRIBUTING.md` | `/docs/…` | Starlight; `sidebar.mjs` is the sidebar |
| `research/<piece>/index.md` | `/research/<piece>/` | `src/pages/research/` |
| `research/about.md` | `/research/about/` | `src/pages/research/about.astro` |
| GitHub Releases | `/releases/v1/...` | `src/lib/releases.mjs` (in `astro:build:done`) |

How to write a page or a piece: [Writing docs and research](../docs/writing.md).

## Commands

Node 22.23.4 or newer, and pnpm. The website is its own pnpm workspace, so its tools stay out of the apps' install.

```sh
pnpm --dir website install
pnpm --dir website exec playwright install chromium   # once: draws the Mermaid diagrams
pnpm --dir website test                               # unit tests for the release feed builder
pnpm --dir website dev                                # http://localhost:4321/
pnpm --dir website build                              # dist/, the whole site + /releases/v1/
```

## How it fits together

- `src/content.config.ts` reads the Markdown where it lives. A doc needs no front matter: its first heading is its
  title (`src/plugins/remark-emberhut.mjs` takes it out of the body), so a file reads the same on GitHub.
- `src/plugins/remark-emberhut.mjs` turns relative links between files into links to their pages, or to GitHub for
  anything that isn't a page, and fails the build on a link to a file that doesn't exist.
- `src/plugins/rehype-emberhut.mjs`: numbered figures, Mermaid diagrams for light and dark paper, and citations from
  a piece's BibTeX file. Math is KaTeX (`remark-math`, `rehype-katex`); diagrams are drawn at build time by
  `rehype-mermaid`, so the pages carry pictures, not a diagram library.
- `src/components/` replaces a few of Starlight's parts with the site's: the header, the footer, the title and the
  theme switch (the site's own `shared/theme.js`: light paper unless a visitor picks dark).
- `src/styles/paper.css` maps the site's colours and type (from `site/site.css`, linked on every page at the same
  `?v=` version as the home page) onto Starlight's, and styles the research.
- `src/lib/releases.mjs`: fetches published GitHub Releases (authenticated with `GITHUB_TOKEN` in CI) and their
  signed `emberhut-desktop-<platform>.json` assets, validates the schemas and download URLs without modifying the
  signed entries, and writes `dist/releases/v1/index.json` (for `site/shared/download.js`) and
  `dist/releases/v1/<platform>/<channel>.json` (for desktop updates). Set `EMBERHUT_RELEASES_SKIP=1` for empty feeds
  offline, or `EMBERHUT_RELEASES_REQUIRED=1` to fail the build if fetching fails.
- `src/plugins/site.mjs`, after the build: leaves `site/README.md` out, runs the release feed generator, checks that every link and asset on every
  built page lands (a broken one fails the build), and writes the docs' and the research's Content-Security-Policy
  into `_headers`. It's the site's policy plus WebAssembly for the search and the hashes of the few inline scripts
  Starlight writes; no `'unsafe-inline'` for scripts.

## Deploys

`.github/workflows/website.yml` builds the site on every pull request and every push to `main` that touches
`site/`, `docs/`, `research/`, `website/` or `CONTRIBUTING.md`, as well as on `release` (`published`, `edited`,
`deleted`) and `workflow_dispatch` (which `.github/workflows/release.yml` calls after publishing a release so the
static feeds refresh immediately), and deploys `dist/` to the Cloudflare Pages project `emberhut`:

- a pull request from a branch of this repository gets a preview at `pr-<number>.emberhut.pages.dev`, linked in a
  comment on the pull request and updated on each push (pull requests from forks are built and checked, not
  deployed, because they don't get the deploy token);
- a push to `main` deploys to production, emberhut.com.

The workflow needs two repository secrets: `CLOUDFLARE_API_TOKEN`, a token that can only edit Cloudflare Pages, and
`CLOUDFLARE_ACCOUNT_ID`.

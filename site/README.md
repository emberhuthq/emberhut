# site

The public website's hand-written pages, served at [emberhut.com](https://emberhut.com) by Cloudflare Pages: the
home page, the download page, the privacy and terms pages, the pairing page and the 404 page. The docs
(`/docs/`, from `docs/`) and the research (`/research/`, from `research/`) are built around these pages by
`website/`, which publishes this folder as it is beside them; see [website/README.md](../website/README.md).

It's hand-written HTML and CSS with a few small ES modules, no build step and no third-party scripts: fonts,
images, scripts and release metadata all load from this site, and nothing tracks visitors.

```
index.html              the home page
privacy/ terms/         one index.html each; trademarks/ holds the trademark notices
download/               the download page: the same download card as the home page, what a release holds,
                        the Windows steps while the installer is unsigned, and checking a download
pair/                   for a pairing link opened in a browser: shows the code after the "#", which never
                        reaches a server
oauth/callback/         where a desktop sign-in comes back from the account's provider: hands the answer on to
                        emberhut://oauth/callback, which the app claims
404.html                served by Pages for any unknown path
site.css, site.js       the pages' own styles and the home page's script
shared/
  cbase.css, cta.css    base styles and the main button
  app.css, demo.js      the working model of the app in the hero (rooms, the agent working, the approval
                        card with Go ahead / Stop and Undo)
  comic.js              the "A day with it" strip; it shares the hero's answer, so one booking has one answer
  ember.css, ember.js   the living ember: its layers are in ember/, and it glows, blinks, hops and talks
  reveal.js, copy.js    sections that fade in, copy buttons
  doc.js, pair.js       the inner pages' script, and reading a pairing link's code
  oauth.js              passing a desktop sign-in's answer on to the app
  download.js           the download buttons and card: pick this visitor's installer from `/releases/v1/index.json`
  fonts/                Instrument Serif and Instrument Sans (Latin subsets) for the pages, each with its
                        licence; Baloo 2 and Figtree come with the shared base styles and aren't used here
  brand/                the app icon and favicon
  logos/                the services' logos, unchanged from each brand's own files (see below)
  theme.js              light paper for everyone; the footer's Dark paper button switches, kept in the browser
_headers                response headers: CSP (scripts and connections to this site only), HSTS, caching (including
                        5-minute caching on `/releases/*`)
favicon.svg, apple-touch-icon.png, og.png, robots.txt, sitemap.xml
```

## What the page may say

Every claim on the home page describes what the code does today. Things that aren't built yet are marked
"soon" or "planned" (WhatsApp, calendar and iMessage, the store apps, the relay), and sharing an agent is
marked as an early preview set up through the API. Emberhut is in alpha: the header carries an Alpha tag, and the Mac and Windows apps are alpha downloads; the Windows
installer isn't code-signed yet, and the page says so. Change the page when those change.

## The download buttons

The main action on every page is downloading Emberhut for the visitor's own system. `shared/download.js` fills
every `data-dl-button` link (the header's compact one, the hero's and the closing section's), every `data-dl-meta`
line under them, and the card marked `data-download` on the home page and on `/download/`. Without JavaScript, or
when the static feed doesn't answer, the buttons go to the releases page. With it:

- it reads `/releases/v1/index.json` from this site (built at deploy time from GitHub Releases; no cookies, no
  third-party API request), gives up after 5 seconds, and keeps the answer in session storage for 10 minutes;
- the newest release wins by its tag (`-alpha.N`, then `-beta.N`, then `-rc.N`, then the plain `vX.Y.Z`). A
  pre-release is labelled by its suffix ("Alpha · 0.1.0-alpha.1", "Beta · …", "Release candidate · …"), and the
  newest stable release, if any, is offered beside it;
- the button matches the visitor's system: "Download for macOS (Apple Silicon)" (`-macos-arm64.dmg`, with an Intel `-macos-x64.dmg` link below and legacy `-macos-universal.dmg` fallback), "Download for macOS (Intel)" when Intel is detected, "Download for Windows" (`-windows-x64.exe`, with legacy `-windows-x64.msi` fallback), and "Download Linux Server" / `.AppImage` for Linux (the archive for the visitor's CPU when detected, else x64). Desktop cards also display SHA-256 checksums and a collapsible "All platforms & SHA256SUMS" section. Phones link to the Mobile (iPhone & Android) beta card; with no releases at all the card says the first alpha is coming; no button is ever dead;
- the waitlist is never the main action: one small "Not ready for alpha? Get notified for beta" link in the card;
- while `WINDOWS_SIGNED` is `false`, the Windows link carries a note about SmartScreen.

Reading `/releases/v1/index.json` avoids sending the visitor's browser straight to GitHub's API; GitHub sees the
visitor only once they click a download link.

The services are shown with their own logos, taken unchanged from each brand's published files (Google's
PNG icons for Gmail and Google Calendar, SVGs for the rest), only to say what Emberhut works with. Keep them
as the brands ask: never recoloured, filtered, outlined or shadowed; 32 px on desktop and 28 px on phones;
at least half the logo's width clear on every side; the name set as a caption below, never as a lockup.
Apple publishes no iMessage logo for others to use, so iMessage has a plain icon. The trademark notices
are on their own page, `/trademarks/`, linked from every footer; keep it in step with the names and logos
the page uses.

## The paper

The look is paper on a kraft desk, all in CSS: an SVG noise grain on the kraft, a repeating torn-edge mask
on the sheets behind the connectors and the devices, clip-paths for the torn strip and the tape's ends, and
ruled lines on the index card. There are no texture images.

## Caching

Pages link every stylesheet and script with `?v=<version>`, one version for the whole site, and modules
import each other with the same `?v=`. Those files are cached for a year, so after changing any CSS or JS,
put a new version in every `?v=` (pages and imports alike). Art, icons and the ember's layers are cached for
a day; fonts for a year (a new font gets a new file name).

## Motion and accessibility

All motion is CSS and stops under `prefers-reduced-motion`. The pages are light paper whatever the system
setting; the footer's Dark paper button switches to dark (`html[data-theme="dark"]`), and the browser keeps
that choice in its local storage.

## Preview and deploy

These pages are published together with the docs and the research, by `website/`:

```sh
pnpm --dir website install
pnpm --dir website dev       # http://localhost:4321/, with /docs/ and /research/
pnpm --dir website build     # the whole site in website/dist/
```

A pull request that changes this folder gets a preview link from the Website workflow
(`.github/workflows/website.yml`), and merging it to `main` publishes it. This README is left out of the
published site. Nothing here is deployed by hand any more: a deploy of this folder alone would take the docs and
the research off the site.

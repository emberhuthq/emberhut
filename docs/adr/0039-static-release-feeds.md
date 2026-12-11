# 0039. Static release feeds on opensecond.ai

- Status: Accepted
- Date: 2026-12-01
- Supersedes in part: [ADR 0032](0032-github-releases.md) (how the desktop app and the website discover
  published releases; GitHub Releases and its signed per-release feeds remain the source of truth)

## Context

Under ADR 0032, every desktop app and every visitor to the download page listed releases directly
against GitHub's unauthenticated REST API (`api.github.com/repos/opensecond/opensecond/releases`).
GitHub enforces a strict 60 requests/hour IP limit on unauthenticated API calls. On shared office
networks, carrier-grade NAT, or VPN exit nodes, unrelated traffic quickly exhausts that shared
quota, stalling desktop update checks and breaking browser download buttons even though the
installer downloads themselves come from GitHub's release CDN without API calls.

## Decision

1. **Static feeds generated at build time.** During `.github/workflows/website.yml`, `website/src/lib/releases.mjs`
   queries GitHub Releases once using `GITHUB_TOKEN`, downloads each platform's signed
   `opensecond-desktop-<platform>.json` asset, validates its schema, version, build, signatures, and
   GitHub download URLs without modifying the signed `Release` objects, and writes static JSON files
   into `dist/releases/v1/`:
   - `/releases/v1/<platform>/<channel>.json` for `macos` and `windows` across `alpha`, `beta`, and
     `stable` (up to the newest 10 releases matching that channel, in `ReleaseFeed` format 1);
   - `/releases/v1/index.json` for `site/shared/download.js` on the website, eliminating browser API
     requests to `api.github.com` and tightening the site CSP to `connect-src 'self'`.
2. **Short CDN caching and automatic refresh.** Cloudflare Pages serves `/releases/*` with
   `Cache-Control: public, max-age=300` so newly published releases propagate within five minutes.
   Because publishing a release with `GITHUB_TOKEN` does not fire `release` events on other workflows,
   `.github/workflows/release.yml` explicitly dispatches `website.yml` on `main` at the end of its
   `publish` job, and `website.yml` also listens to `release` (`published`, `edited`, `deleted`) for
   manual release edits.
3. **Desktop primary discovery with GitHub fallback.** The desktop updater reads
   `https://opensecond.ai/releases/v1/<platform>/<channel>.json` in a single HTTPS GET with zero
   GitHub API calls in the normal path. It falls back to `api.github.com` only if `opensecond.ai` is
   unreachable or returns an error.
4. **Unchanged trust model.** The static files are untrusted cache/discovery documents. The desktop
   app still refuses any payload URL outside `https://github.com/opensecond/opensecond/releases/download/`,
   and verifies exact size, SHA-256, minisign signature and trusted comment (binding version, build,
   payload hash, and notes hash), plus macOS Developer ID signature and notarization.

## Consequences

- Normal desktop update checks and website visits consume zero unauthenticated `api.github.com`
  requests and never hit shared-IP API rate limits.
- A release appears on `opensecond.ai/releases/v1/` as soon as `website.yml` deploys and CDN caches
  expire (typically within a few minutes); the GitHub Releases fallback remains available if the
  static host is unreachable.
- Local and fork website builds remain self-contained: when `GITHUB_TOKEN` is absent or offline
  (outside required production/same-repo CI builds), the generator emits valid empty feeds rather
  than failing the build.

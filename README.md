<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/emberhut-lockup-on-dark.svg">
    <img src="assets/brand/emberhut-lockup-on-light.svg" alt="Emberhut" width="360">
  </picture>
</p>

# Emberhut

[![status: alpha](https://img.shields.io/badge/status-alpha-b83d0c)](#status)

**Emberhut** is an open-source personal assistant you run yourself: a desktop app, **Emberhut**,
and the server it talks to, both written in Rust. Website: [emberhut.com](https://emberhut.com).

## Status

**Alpha**: early and changing fast; expect rough edges. Your data stays on your own hut.

- **Works today:** the desktop app for macOS and Windows with the hut inside, the phone app in
  testing, pairing, your ember with Claude or another model provider, Gmail (read-only), Slack
  (sends only after you OK them), Chrome in its own tab group, the Mac helper, in-app updates,
  and the hut on its own for Linux, macOS and Windows. Downloads are on
  [GitHub Releases](https://github.com/emberhuthq/emberhut/releases).
- **Coming:** the beta, the relay (so the phone reaches your hut from anywhere), signed Windows
  builds, and the store apps.
- **Issues:** report them in [GitHub Issues](https://github.com/emberhuthq/emberhut/issues);
  security issues as [SECURITY.md](SECURITY.md) says.

## What's here

```
apps/desktop        the desktop app Emberhut (GPUI), macOS first, Linux and Windows next
apps/hands          Emberhut Hands, the helper on the owner's Mac (Accessibility, screen, recording)
apps/mobile         the React Native app for iOS and Android (moving in)
apps/web            the web app, TypeScript and React (coming)
crates/emberhut-server  the server (axum)
crates/emberhut-core    domain logic, no I/O
crates/emberhut-db      SeaORM entities and migrations
crates/emberhut-api     the API types and their OpenAPI schemas
crates/emberhut-client  the Rust client the desktop app uses
crates/emberhut-cli     emberhut, the command line: your ember from the terminal
crates/emberhut-runner  the runner: coding-agent sessions on each of your machines (crates/emberhut-runner/README.md)
packages/           TypeScript packages: the generated API client, design tokens
deploy/             Docker image and compose file for self-hosting
site/               the website, emberhut.com: static HTML on Cloudflare Pages
xtask/              cargo xtask: macOS bundle, release (docs/releasing.md)
docs/               architecture.md, releasing.md and the ADRs
assets/brand/       the Emberhut mark: vector masters, lockups and the social preview
```

The Rust server is the single source of truth for the API. The OpenAPI document and the
TypeScript client will be generated from it, with tests and CI holding both to it. See
[docs/architecture.md](docs/architecture.md). Releases are GitHub releases; how they are made is
in [docs/releasing.md](docs/releasing.md).

## Install

Download the Mac or Windows app, or the server on its own, from the
[releases](https://github.com/emberhuthq/emberhut/releases) or [emberhut.com/download](https://emberhut.com/download/).
Install: [docs/install.md](docs/install.md).

## Build

```sh
cargo build --workspace              # everything
cargo run -p emberhut-desktop            # the desktop app (Emberhut)
cargo run -p emberhut-server             # the server
```

The desktop app needs a few system libraries on Linux; see [CONTRIBUTING.md](CONTRIBUTING.md).

## From the terminal

```sh
TAG=v0.1.0-alpha.1   # the newest release, from the releases page
curl -fsSL "https://github.com/emberhuthq/emberhut/releases/download/$TAG/install-cli.sh" | sh
emberhut login
emberhut status
emberhut ask "what's waiting on me?"
```

`emberhut` checks your hut, asks and chats, and follows tasks, as text or `--json` for scripts.
See [docs/cli.md](docs/cli.md) (Windows: `install-cli.ps1`).

## Quality bar

Every change passes `rustfmt`, `clippy` (pedantic, warnings denied), the test suite,
`cargo deny` and `cargo machete` in CI. See [CONTRIBUTING.md](CONTRIBUTING.md) and
[ADR 0001](docs/adr/0001-workspace-and-quality-bar.md).

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)
- MIT license ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)

at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for
inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual licensed
as above, without any additional terms or conditions.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/emberhut-lockup-on-dark.svg">
    <img src="assets/brand/emberhut-lockup-on-light.svg" alt="Emberhut" width="360">
  </picture>
</p>

# Emberhut

[![status: alpha](https://img.shields.io/badge/status-alpha-b83d0c)](#status)

**Emberhut** is an open-source personal assistant you run yourself: a desktop app, **Emberhut**
(Electron + React/TypeScript in `apps/desktop`), and the server it talks to, written in Rust. Website: [emberhut.com](https://emberhut.com).

## Status

**Alpha**: early and changing fast; expect rough edges. Your data stays on your own hut. What works today
and what's coming is in [Getting started](https://emberhut.com/docs/getting-started/). Downloads are on
[GitHub Releases](https://github.com/emberhuthq/emberhut/releases) and
[emberhut.com/download](https://emberhut.com/download/). Report issues in
[GitHub Issues](https://github.com/emberhuthq/emberhut/issues); security issues as [SECURITY.md](SECURITY.md) says.

## Docs

The docs are at [emberhut.com/docs](https://emberhut.com/docs/), built from [`docs/`](docs/README.md) in this
repository:

- [Getting started](https://emberhut.com/docs/getting-started/), [Install](https://emberhut.com/docs/install/)
  and [the command line](https://emberhut.com/docs/cli/), `emberhut`, for your ember from the terminal
- Using it: [huts and runners](https://emberhut.com/docs/huts/), [rooms](https://emberhut.com/docs/rooms/),
  [tasks](https://emberhut.com/docs/tasks/), [memory](https://emberhut.com/docs/memory/),
  [connections](https://emberhut.com/docs/connections/)
- How it's built: [architecture](https://emberhut.com/docs/architecture/), [the API](https://emberhut.com/docs/api/)
  and the [decision records](https://emberhut.com/docs/adr/)
- [Contributing](CONTRIBUTING.md) and [writing docs and research](https://emberhut.com/docs/writing/)

Research write-ups from the project are at [emberhut.com/research](https://emberhut.com/research/), from
[`research/`](research/README.md). The easiest way to write one: tell your ember the topic and your notes, and a
coding session drafts the piece in this format as a pull request for you to edit. To start one yourself,
`cargo xtask research new "<title>"`; [how to write a research piece](https://emberhut.com/research/how-to-write/).

## Build

```sh
cargo build --workspace                                      # Rust server, core, CLI, and xtask
cargo run -p emberhut-server                                 # the server
pnpm install --frozen-lockfile
pnpm --filter @emberhut/desktop run dev:electron    # the desktop app
```

The repository is also a Nix flake: `nix run github:emberhuthq/emberhut#emberhut-server`, a NixOS module for the server
and the runner, and a Home Manager module; see [NixOS and Nix](https://emberhut.com/docs/nixos/).

The Rust and Node/pnpm toolchains and the quality bar every change passes are in
[CONTRIBUTING.md](CONTRIBUTING.md); the repository's layout is in [docs/architecture.md](docs/architecture.md).

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)
- MIT license ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)

at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for
inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual licensed
as above, without any additional terms or conditions.

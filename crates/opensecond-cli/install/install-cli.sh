#!/bin/sh
# Installs the OpenSecond command line for this user on Linux or macOS, from a release's own copy
# of this script (TAG: the release, e.g. v0.1.0-alpha.2):
#
#   curl -fsSL https://github.com/opensecond/opensecond/releases/download/TAG/install-cli.sh | sh
#
# Options (or the environment variable in brackets):
#   --version V     the release to install (default: this script's release, else the newest)
#   --bin DIR       where `opensecond` goes                              [OPENSECOND_CLI_BIN]
#                   (default: ~/.local/bin)
#
# OPENSECOND_CLI_DOWNLOADS replaces https://github.com/opensecond/opensecond/releases/download, for a
# mirror holding the same v<version>/ folders.
#
# It downloads the release's build for this computer, checks it against the release's
# SHA256SUMS and puts the binary in the bin folder, replacing an older one. Nothing needs root.
set -eu

REPO="opensecond/opensecond"
# The release workflow writes its version here; empty means the newest release, a pre-release
# included (GitHub's "latest" is the newest stable one only).
SCRIPT_VERSION=""

version="$SCRIPT_VERSION"
bin="${OPENSECOND_CLI_BIN:-$HOME/.local/bin}"
downloads="${OPENSECOND_CLI_DOWNLOADS:-https://github.com/$REPO/releases/download}"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'install-cli: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat << 'USAGE'
Usage: install-cli.sh [--version V] [--bin DIR]

  --version V     the release to install (default: this script's release, else the newest)
  --bin DIR       where `opensecond` goes (or OPENSECOND_CLI_BIN; default: ~/.local/bin)
USAGE
}

needs_value() {
  if [ $# -lt 2 ] || [ -z "$2" ]; then fail "$1 needs a value"; fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) needs_value "$@"; version="$2"; shift 2 ;;
    --bin) needs_value "$@"; bin="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) fail "unknown option $1 (see --help)" ;;
  esac
done

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=macos ;;
  *) fail "this script is for Linux and macOS; on Windows use install-cli.ps1" ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "there is no opensecond build for $(uname -m)" ;;
esac
# A shell running under Rosetta reports x86_64 on an Apple silicon Mac; the native build is better.
if [ "$os" = macos ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2> /dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi
target="$os-$arch"

if command -v curl > /dev/null 2>&1; then
  fetch() { curl -fsSL --retry 3 -o "$2" "$1"; }
elif command -v wget > /dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  fail "needs curl or wget"
fi
if command -v sha256sum > /dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d' ' -f1; }
else
  sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

if [ -z "$version" ]; then
  # Newest first; an anonymous request never sees drafts, so the first one is the newest
  # published release, pre-releases included.
  fetch "https://api.github.com/repos/$REPO/releases?per_page=10" "$tmp/releases.json" ||
    fail "can't list the releases; name one with --version"
  version=$(grep -o '"tag_name": *"[^"]*"' "$tmp/releases.json" | head -n 1 | sed 's/.*"\([^"]*\)"$/\1/')
  [ -n "$version" ] || fail "can't find a published release; name one with --version"
fi
version="${version#v}"
case "$version" in
  *[!0-9A-Za-z.-]* | "") fail "not a version: $version" ;;
esac

base="$downloads/v$version"
file="opensecond-$version-$target.tar.gz"
say "Downloading opensecond $version for $target..."
fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || fail "release v$version has no SHA256SUMS (is it published?)"
want=$(awk -v f="$file" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
[ -n "$want" ] || fail "release v$version has no opensecond build for $target"
fetch "$base/$file" "$tmp/$file" || fail "can't download $base/$file"
got=$(sha256 "$tmp/$file")
[ "$want" = "$got" ] || fail "$file's SHA-256 is $got, not the $want the release lists"

mkdir -p "$tmp/x"
tar -xzf "$tmp/$file" -C "$tmp/x" --strip-components 1
[ -x "$tmp/x/opensecond" ] || fail "$file holds no opensecond"
mkdir -p "$bin"
# Moved in from beside the target, so a running copy is replaced, never half-written.
cp "$tmp/x/opensecond" "$bin/.opensecond.new"
chmod 755 "$bin/.opensecond.new"
mv -f "$bin/.opensecond.new" "$bin/opensecond"
say "Installed opensecond $version in $bin/opensecond."
case ":$PATH:" in
  *":$bin:"*) ;;
  *) say "$bin is not on your PATH; add it to run opensecond by name." ;;
esac
say "Next: opensecond login"

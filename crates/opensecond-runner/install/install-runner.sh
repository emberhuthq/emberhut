#!/bin/sh
# Installs the OpenSecond runner for this user on Linux or macOS, pairs it with a server and starts
# it as a service:
#
#   curl -fsSL https://github.com/opensecond/opensecond/releases/latest/download/install-runner.sh | sh -s -- --server URL --pair CODE
#
# Options (or the environment variable in brackets):
#   --server URL                 the OpenSecond server to pair with             [OPENSECOND_SERVER]
#   --pair CODE                  the pairing code from the app's Machines page [OPENSECOND_PAIR_CODE]
#   --version V                  the release to install (default: this script's release, else the latest)
#   --prefix DIR                 where the runner is installed                [OPENSECOND_RUNNER_PREFIX]
#                                (default: ~/.local/lib/opensecond-runner)
#   --install-agents [MODE]      install missing agent CLIs: all, claude, or acp
#                                (bare flag means all)                        [OPENSECOND_INSTALL_AGENTS]
#   --acp-install-cmd CMD        custom shell command to install an ACP agent [OPENSECOND_ACP_INSTALL_CMD]
#
# OPENSECOND_RUNNER_DOWNLOADS replaces https://github.com/opensecond/opensecond/releases/download, for
# a mirror holding the same v<version>/ folders.
#
# It downloads the release's build for this machine, checks it against the release's SHA256SUMS,
# unpacks it into <prefix>/versions/<version>, points <prefix>/current at it and links
# ~/.local/bin/opensecond-runner to it. With --install-agents it also installs missing agent CLIs
# (Claude Code and/or agy). With a server and a code it then runs
# `opensecond-runner install --server URL --pair CODE`, which pairs the runner and starts its
# service (a systemd user unit on Linux, a launchd agent on macOS) through <prefix>/current, so a
# later upgrade only moves that link. Nothing needs root.
set -eu

REPO="opensecond/opensecond"
# The release workflow writes its version here; empty means the latest release.
SCRIPT_VERSION=""

server="${OPENSECOND_SERVER:-}"
code="${OPENSECOND_PAIR_CODE:-}"
version="$SCRIPT_VERSION"
prefix="${OPENSECOND_RUNNER_PREFIX:-$HOME/.local/lib/opensecond-runner}"
downloads="${OPENSECOND_RUNNER_DOWNLOADS:-https://github.com/$REPO/releases/download}"
install_agents="${OPENSECOND_INSTALL_AGENTS:-}"
acp_install_cmd="${OPENSECOND_ACP_INSTALL_CMD:-}"
claude_url="${OPENSECOND_CLAUDE_INSTALL_URL:-https://claude.ai/install.sh}"
acp_url="${OPENSECOND_ACP_INSTALL_URL:-https://antigravity.google/cli/install.sh}"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'install-runner: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat << 'USAGE'
Usage: install-runner.sh [--server URL --pair CODE] [--version V] [--prefix DIR]
                         [--install-agents [all|claude|acp]] [--acp-install-cmd CMD]

  --server URL             the OpenSecond server to pair with (or OPENSECOND_SERVER)
  --pair CODE              the pairing code from the app's Machines page (or OPENSECOND_PAIR_CODE)
  --version V              the release to install (default: this script's release, else the latest)
  --prefix DIR             where the runner is installed (or OPENSECOND_RUNNER_PREFIX;
                           default: ~/.local/lib/opensecond-runner)
  --install-agents [MODE]  install missing agent CLIs: all, claude, or acp
                           (bare flag means all; or OPENSECOND_INSTALL_AGENTS)
  --acp-install-cmd CMD    custom shell command to install an alternative ACP agent
                           (or OPENSECOND_ACP_INSTALL_CMD)
USAGE
}

needs_value() {
  if [ $# -lt 2 ] || [ -z "$2" ]; then fail "$1 needs a value"; fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --server) needs_value "$@"; server="$2"; shift 2 ;;
    --pair) needs_value "$@"; code="$2"; shift 2 ;;
    --version) needs_value "$@"; version="$2"; shift 2 ;;
    --prefix) needs_value "$@"; prefix="$2"; shift 2 ;;
    --install-agents)
      if [ $# -ge 2 ]; then
        case "$2" in
          all | claude | acp | 1 | true)
            install_agents="$2"
            shift 2
            ;;
          *)
            install_agents="all"
            shift
            ;;
        esac
      else
        install_agents="all"
        shift
      fi
      ;;
    --install-agents=*)
      install_agents="${1#*=}"
      [ -n "$install_agents" ] || fail "--install-agents= needs a value (all, claude, or acp)"
      shift
      ;;
    --acp-install-cmd) needs_value "$@"; acp_install_cmd="$2"; shift 2 ;;
    --acp-install-cmd=*)
      acp_install_cmd="${1#*=}"
      [ -n "$acp_install_cmd" ] || fail "--acp-install-cmd= needs a value"
      shift
      ;;
    -h | --help) usage; exit 0 ;;
    *) fail "unknown option $1 (see --help)" ;;
  esac
done

if [ -n "$install_agents" ]; then
  case "$install_agents" in
    1 | true | all) install_agents="all" ;;
    claude | acp) ;;
    *) fail "unknown --install-agents value $install_agents (expected all, claude, or acp)" ;;
  esac
fi

find_agent() {
  _fa_name="$1"
  _fa_found=""
  if _fa_found=$(command -v "$_fa_name" 2> /dev/null) && [ -f "$_fa_found" ] && [ -x "$_fa_found" ]; then
    printf '%s\n' "$_fa_found"
    return 0
  fi
  for _fa_dir in "$HOME/.local/bin" "/opt/homebrew/bin" "/usr/local/bin"; do
    if [ -f "$_fa_dir/$_fa_name" ] && [ -x "$_fa_dir/$_fa_name" ]; then
      printf '%s\n' "$_fa_dir/$_fa_name"
      return 0
    fi
  done
  return 1
}

report_agents() {
  _ra_claude=$(find_agent claude || true)
  _ra_acp=$(find_agent agy || true)
  say "Agent CLIs:"
  if [ -n "$_ra_claude" ]; then
    say "  claude  installed ($_ra_claude)"
  else
    say "  claude  missing (install: curl -fsSL https://claude.ai/install.sh | bash)"
  fi
  if [ -n "$_ra_acp" ]; then
    say "  acp     installed ($_ra_acp)"
  else
    say "  acp     missing (install: curl -fsSL https://antigravity.google/cli/install.sh | bash)"
  fi
  if [ -z "$_ra_claude" ] || [ -z "$_ra_acp" ]; then
    say "Or re-run this installer with --install-agents to install missing agents automatically."
  fi
}

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=macos ;;
  *) fail "this script is for Linux and macOS; on Windows use install-runner.ps1" ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "there is no runner build for $(uname -m)" ;;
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
  fetch "https://api.github.com/repos/$REPO/releases/latest" "$tmp/latest.json" ||
    fail "can't find the latest release; name one with --version"
  version=$(sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' "$tmp/latest.json" | head -n 1)
  [ -n "$version" ] || fail "can't read the latest release's version; name one with --version"
fi
version="${version#v}"
case "$version" in
  *[!0-9A-Za-z.-]* | "") fail "not a version: $version" ;;
esac

base="$downloads/v$version"
file="opensecond-runner-$version-$target.tar.gz"
say "Downloading opensecond-runner $version for $target..."
fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || fail "release v$version has no SHA256SUMS (is it published?)"
want=$(awk -v f="$file" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
[ -n "$want" ] || fail "release v$version has no runner build for $target"
fetch "$base/$file" "$tmp/$file" || fail "can't download $base/$file"
got=$(sha256 "$tmp/$file")
[ "$want" = "$got" ] || fail "$file's SHA-256 is $got, not the $want the release lists"

dest="$prefix/versions/$version"
mkdir -p "$prefix/versions"
rm -rf "$dest.new"
mkdir -p "$dest.new"
tar -xzf "$tmp/$file" -C "$dest.new" --strip-components 1
[ -x "$dest.new/opensecond-runner" ] || fail "$file holds no opensecond-runner"
rm -rf "$dest"
mv "$dest.new" "$dest"
ln -sfn "$dest" "$prefix/current"
mkdir -p "$HOME/.local/bin"
ln -sfn "$prefix/current/opensecond-runner" "$HOME/.local/bin/opensecond-runner"
runner="$prefix/current/opensecond-runner"
# The service runs the runner through `current`, which stays the same across upgrades.
OPENSECOND_RUNNER_LAUNCHER="$runner"
export OPENSECOND_RUNNER_LAUNCHER
say "Installed opensecond-runner $version in $dest (linked from ~/.local/bin/opensecond-runner)."
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) say "$HOME/.local/bin is not on your PATH; add it to run opensecond-runner by name." ;;
esac

agents_newly_installed=0
if [ -n "$install_agents" ]; then
  had_claude=0
  had_acp=0
  if find_agent claude > /dev/null; then had_claude=1; fi
  if find_agent agy > /dev/null; then had_acp=1; fi

  agents_script=""
  if [ -f "$0" ]; then
    script_dir=$(dirname -- "$0")
    if [ -f "$script_dir/install-agents.sh" ]; then
      agents_script="$script_dir/install-agents.sh"
    fi
  fi
  if [ -z "$agents_script" ] && fetch "$base/install-agents.sh" "$tmp/install-agents.sh" 2> /dev/null; then
    agents_script="$tmp/install-agents.sh"
  fi
  if [ -n "$agents_script" ]; then
    if [ -n "$acp_install_cmd" ]; then
      sh "$agents_script" --agents "$install_agents" --bin-dir "$HOME/.local/bin" --acp-install-cmd "$acp_install_cmd"
    else
      sh "$agents_script" --agents "$install_agents" --bin-dir "$HOME/.local/bin"
    fi
  else
    fallback_claude=0
    fallback_acp=0
    if { [ "$install_agents" = "all" ] || [ "$install_agents" = "claude" ]; } && [ "$had_claude" -eq 0 ]; then
      command -v bash > /dev/null 2>&1 || fail "installing Claude Code requires bash"
      say "Installing Claude Code from $claude_url..."
      fetch "$claude_url" "$tmp/install-claude.sh" || fail "cannot download $claude_url"
      bash "$tmp/install-claude.sh"
      fallback_claude=1
    fi
    if { [ "$install_agents" = "all" ] || [ "$install_agents" = "acp" ]; } && [ "$had_acp" -eq 0 ]; then
      if [ -n "$acp_install_cmd" ]; then
        say "Installing ACP agent (agy)..."
        sh -c "$acp_install_cmd"
      else
        command -v bash > /dev/null 2>&1 || fail "installing agy requires bash"
        say "Installing ACP agent (agy) from $acp_url..."
        fetch "$acp_url" "$tmp/install-acp.sh" || fail "cannot download $acp_url"
        bash "$tmp/install-acp.sh" --dir "$HOME/.local/bin"
      fi
      fallback_acp=1
    fi
    if [ "$fallback_claude" -eq 1 ] || [ "$fallback_acp" -eq 1 ]; then
      say "Next steps for newly installed agents:"
      if [ "$fallback_claude" -eq 1 ]; then
        say "  - Claude Code: opensecond-runner accounts login default (or: claude auth login)"
      fi
      if [ "$fallback_acp" -eq 1 ]; then
        say "  - ACP (agy): run 'agy' in a terminal to complete sign-in"
      fi
    fi
  fi

  if [ "$had_claude" -eq 0 ] && find_agent claude > /dev/null; then agents_newly_installed=1; fi
  if [ "$had_acp" -eq 0 ] && find_agent agy > /dev/null; then agents_newly_installed=1; fi
fi

if [ -n "$server" ] && [ -n "$code" ]; then
  "$runner" install --server "$server" --pair "$code"
else
  if [ "$agents_newly_installed" -eq 1 ] && "$runner" paired > /dev/null 2>&1; then
    if "$runner" service restart > /dev/null 2>&1; then
      say "Restarted the opensecond-runner service so it picks up the newly installed agents."
    else
      say "If the runner service is installed, restart it to pick up the new agents: opensecond-runner service restart"
    fi
  fi
  if ! "$runner" paired > /dev/null 2>&1; then
    say "To pair it with your server and start its service, get a code from the app's Machines page, then run:"
    say "  opensecond-runner install --server <your server> --pair <code>"
  fi
  say "If its service was installed before, restart it to run this version: opensecond-runner service restart"
fi

if [ -z "$install_agents" ]; then
  report_agents
fi

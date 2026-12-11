#!/bin/sh
# Checks for and installs coding-agent CLIs (Claude Code and the default ACP agent, agy) into
# ~/.local/bin for opensecond-runner on Linux and macOS:
#
#   curl -fsSL https://github.com/opensecond/opensecond/releases/latest/download/install-agents.sh | sh
#
# Options (or the environment variable in brackets):
#   --agents MODE           all, claude, or acp (default: all)           [OPENSECOND_INSTALL_AGENTS]
#   --check                 report installed vs missing without changing anything  [OPENSECOND_CHECK=1]
#   --bin-dir DIR           where agent binaries are placed (default: ~/.local/bin) [OPENSECOND_BIN_DIR]
#   --acp-install-cmd CMD   custom shell command to install an ACP agent   [OPENSECOND_ACP_INSTALL_CMD]
#   --acp-binary NAME       ACP binary name to check (default: agy)        [OPENSECOND_ACP_BINARY]
#
# Official installers invoked by default:
#   Claude Code: https://claude.ai/install.sh
#   ACP (agy):   https://antigravity.google/cli/install.sh
# Use --acp-install-cmd (with --acp-binary if not agy) to install another ACP-compatible agent CLI.
set -eu

agents="${OPENSECOND_INSTALL_AGENTS:-all}"
check=0
case "${OPENSECOND_CHECK:-}" in
  1 | true | yes) check=1 ;;
esac
bin_dir="${OPENSECOND_BIN_DIR:-$HOME/.local/bin}"
acp_install_cmd="${OPENSECOND_ACP_INSTALL_CMD:-}"
acp_binary="${OPENSECOND_ACP_BINARY:-agy}"
claude_url="${OPENSECOND_CLAUDE_INSTALL_URL:-https://claude.ai/install.sh}"
acp_url="${OPENSECOND_ACP_INSTALL_URL:-https://antigravity.google/cli/install.sh}"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'install-agents: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat << 'USAGE'
Usage: install-agents.sh [--agents all|claude|acp] [--check] [--bin-dir DIR]
                         [--acp-install-cmd CMD] [--acp-binary NAME]

  --agents MODE          which agents to check or install: all, claude, or acp
                         (default: all; or OPENSECOND_INSTALL_AGENTS)
  --check                dry-run: show installed vs missing agents and exit 0
                         (or OPENSECOND_CHECK=1)
  --bin-dir DIR          destination directory (default: ~/.local/bin;
                         or OPENSECOND_BIN_DIR)
  --acp-install-cmd CMD  custom shell command to install an alternative ACP agent
                         (or OPENSECOND_ACP_INSTALL_CMD)
  --acp-binary NAME      ACP executable name to detect (default: agy;
                         or OPENSECOND_ACP_BINARY)

Official installers used by default:
  claude  curl -fsSL https://claude.ai/install.sh | bash
  acp     curl -fsSL https://antigravity.google/cli/install.sh | bash -s -- --dir ~/.local/bin
USAGE
}

needs_value() {
  if [ $# -lt 2 ] || [ -z "$2" ]; then fail "$1 needs a value"; fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --agents) needs_value "$@"; agents="$2"; shift 2 ;;
    --agents=*)
      agents="${1#*=}"
      [ -n "$agents" ] || fail "--agents= needs a value"
      shift
      ;;
    --check) check=1; shift ;;
    --bin-dir) needs_value "$@"; bin_dir="$2"; shift 2 ;;
    --bin-dir=*)
      bin_dir="${1#*=}"
      [ -n "$bin_dir" ] || fail "--bin-dir= needs a value"
      shift
      ;;
    --acp-install-cmd) needs_value "$@"; acp_install_cmd="$2"; shift 2 ;;
    --acp-install-cmd=*)
      acp_install_cmd="${1#*=}"
      [ -n "$acp_install_cmd" ] || fail "--acp-install-cmd= needs a value"
      shift
      ;;
    --acp-binary) needs_value "$@"; acp_binary="$2"; shift 2 ;;
    --acp-binary=*)
      acp_binary="${1#*=}"
      [ -n "$acp_binary" ] || fail "--acp-binary= needs a value"
      shift
      ;;
    -h | --help) usage; exit 0 ;;
    *) fail "unknown option $1 (see --help)" ;;
  esac
done

case "$agents" in
  1 | true | all) agents="all" ;;
  claude | acp) ;;
  *) fail "unknown --agents value: $agents (expected all, claude, or acp)" ;;
esac

want_claude=0
want_acp=0
case "$agents" in
  all) want_claude=1; want_acp=1 ;;
  claude) want_claude=1 ;;
  acp) want_acp=1 ;;
esac

find_bin() {
  _fb_name="$1"
  _fb_found=""
  if _fb_found=$(command -v "$_fb_name" 2> /dev/null) && [ -f "$_fb_found" ] && [ -x "$_fb_found" ]; then
    printf '%s\n' "$_fb_found"
    return 0
  fi
  for _fb_dir in "$bin_dir" "$HOME/.local/bin" "/opt/homebrew/bin" "/usr/local/bin"; do
    [ -n "$_fb_dir" ] || continue
    if [ -f "$_fb_dir/$_fb_name" ] && [ -x "$_fb_dir/$_fb_name" ]; then
      printf '%s\n' "$_fb_dir/$_fb_name"
      return 0
    fi
  done
  return 1
}

fetch_fn=""
setup_fetch() {
  if [ -n "$fetch_fn" ]; then return 0; fi
  if command -v curl > /dev/null 2>&1; then
    fetch_fn="curl"
  elif command -v wget > /dev/null 2>&1; then
    fetch_fn="wget"
  else
    fail "needs curl or wget"
  fi
}

fetch() {
  setup_fetch
  if [ "$fetch_fn" = "curl" ]; then
    curl -fsSL --retry 3 -o "$2" "$1"
  else
    wget -q -O "$2" "$1"
  fi
}

tmp=""
cleanup() {
  if [ -n "$tmp" ]; then
    rm -rf "$tmp"
  fi
}
trap cleanup EXIT INT TERM

ensure_tmp() {
  if [ -z "$tmp" ]; then
    tmp=$(mktemp -d)
  fi
}

installed_claude=0
installed_acp=0

if [ "$want_claude" -eq 1 ]; then
  if claude_path=$(find_bin claude); then
    say "claude: already installed ($claude_path)"
  elif [ "$check" -eq 1 ]; then
    say "claude: missing (would run: curl -fsSL $claude_url | bash)"
  else
    command -v bash > /dev/null 2>&1 || fail "installing Claude Code requires bash"
    ensure_tmp
    say "Installing Claude Code from $claude_url..."
    fetch "$claude_url" "$tmp/install-claude.sh" || fail "cannot download $claude_url"
    bash "$tmp/install-claude.sh"
    if [ "$bin_dir" != "$HOME/.local/bin" ] && [ -x "$HOME/.local/bin/claude" ] && [ ! -e "$bin_dir/claude" ]; then
      mkdir -p "$bin_dir"
      ln -sfn "$HOME/.local/bin/claude" "$bin_dir/claude"
    fi
    if claude_path=$(find_bin claude); then
      say "claude: installed ($claude_path)"
    else
      say "claude: installed (open a new shell or add $bin_dir to PATH)"
    fi
    installed_claude=1
  fi
fi

if [ "$want_acp" -eq 1 ]; then
  if acp_path=$(find_bin "$acp_binary"); then
    say "acp ($acp_binary): already installed ($acp_path)"
  elif [ "$check" -eq 1 ]; then
    if [ -n "$acp_install_cmd" ]; then
      say "acp ($acp_binary): missing (would run: $acp_install_cmd)"
    else
      say "acp ($acp_binary): missing (would run: curl -fsSL $acp_url | bash -s -- --dir $bin_dir)"
    fi
  else
    if [ -n "$acp_install_cmd" ]; then
      say "Installing ACP agent ($acp_binary)..."
      sh -c "$acp_install_cmd"
    else
      command -v bash > /dev/null 2>&1 || fail "installing $acp_binary requires bash"
      ensure_tmp
      mkdir -p "$bin_dir"
      say "Installing ACP agent ($acp_binary) from $acp_url..."
      fetch "$acp_url" "$tmp/install-acp.sh" || fail "cannot download $acp_url"
      bash "$tmp/install-acp.sh" --dir "$bin_dir"
    fi
    if acp_path=$(find_bin "$acp_binary"); then
      say "acp ($acp_binary): installed ($acp_path)"
    else
      say "acp ($acp_binary): installer finished (verify $acp_binary is in $bin_dir or on PATH)"
    fi
    installed_acp=1
  fi
fi

if [ "$check" -eq 0 ] && { [ "$installed_claude" -eq 1 ] || [ "$installed_acp" -eq 1 ]; }; then
  case ":$PATH:" in
    *":$bin_dir:"*) ;;
    *) say "$bin_dir is not on your PATH; add it to run installed agents directly from your shell." ;;
  esac
  say ""
  say "Next steps:"
  if [ "$installed_claude" -eq 1 ]; then
    say "  - Sign in to Claude Code: opensecond-runner accounts login default (or: claude auth login)"
  fi
  if [ "$installed_acp" -eq 1 ]; then
    say "  - Sign in to your ACP agent: run '$acp_binary' in a terminal to complete sign-in"
  fi
  say "  - If opensecond-runner is already running as a service, restart it so it picks up the new agents:"
  say "      opensecond-runner service restart"
fi

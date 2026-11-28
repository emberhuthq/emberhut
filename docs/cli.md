# The `emberhut` command line

Use your ember from the terminal. `emberhut` signs a computer in to a hut's server with the
same one-time pairing codes the apps use, then checks the server and its huts, asks and chats
with your ember, and follows tasks. It is a plain, scriptable command line, not a full-screen
program: every command prints text for a person, or JSON with `--json`, and ends with an exit
code a script can test. Colour is used only on a terminal (and never with `NO_COLOR` set).

## Install

Take the newest release's tag from the [releases page](https://github.com/emberhuthq/emberhut/releases)
(while Emberhut is in alpha and beta that is a pre-release, which GitHub's `latest` link doesn't
reach). macOS and Linux:

```sh
TAG=v0.1.0-alpha.2   # the newest release
curl -fsSL "https://github.com/emberhuthq/emberhut/releases/download/$TAG/install-cli.sh" | sh
```

Windows (PowerShell):

```powershell
$Tag = "v0.1.0-alpha.2"   # the newest release
irm "https://github.com/emberhuthq/emberhut/releases/download/$Tag/install-cli.ps1" | iex
```

The installer downloads the release's build for the computer, checks it against the release's
`SHA256SUMS` and puts `emberhut` in `~/.local/bin` (`%LOCALAPPDATA%\Programs\Emberhut` on
Windows). The archives are on each release too: `emberhut-<version>-<os>-<arch>.tar.gz`
(`.zip` on Windows) for Linux x64 and arm64, macOS arm64 and x64, and Windows x64. From
source: `cargo install --path crates/emberhut-cli --locked`.

## Sign in

```console
$ emberhut login
Make a pairing code on a device that is signed in (the app's Devices settings), or run
`emberhut-server pair` on the hut's computer. A pairing link works too.
Pairing code or link: KQ7M-T2XD
Server [http://127.0.0.1:18990]: https://hut.example.com
Signed in to https://hut.example.com as device 12.
```

In a script, or with a link (which names the server, and whose answer must come from the
machine it names):

```sh
emberhut pair KQ7M-T2XD --server https://hut.example.com
emberhut pair 'https://emberhut.com/pair#id=…&code=…&route=…'
```

The session is kept in the OS keychain where there is one that answers (the macOS Keychain,
the Windows Credential Manager, the Secret Service on Linux), else in a file only this user can
read (0600) in the CLI's folder. `--credentials file` (or `EMBERHUT_CREDENTIALS=file`) picks the
file. `emberhut logout` signs this computer out on the server and forgets the session here;
`--here` only forgets it here.

## Commands

| Command | What it does |
|---------|--------------|
| `emberhut login` | Asks for a pairing code or link (and the server), and signs this computer in |
| `emberhut pair CODE\|LINK` | Signs in without questions |
| `emberhut logout [--here]` | Signs out, on the server too unless `--here` |
| `emberhut status` | The server (reachable, how fast, its version), this device, the huts online, each account's room left |
| `emberhut doctor` | Checks everything and prints each problem with its fix |
| `emberhut huts list` | Every hut, with its state, sessions and when it was last seen |
| `emberhut huts show NAME` | One hut in full: platform, CPU, memory, disks, its runner and sessions |
| `emberhut huts add [--reach URL] [--qr]` | A one-time code for a new computer, and the line that installs its runner and pairs it |
| `emberhut huts forget NAME` | Forgets a paired hut: its runner's token stops working at once |
| `emberhut rooms` | Every room, with what waits in it |
| `emberhut ask "…" [--room R]` | Asks once and prints the answer as it comes |
| `emberhut chat [--room R]` | Chats line by line, answers streamed, your lines kept in a history |
| `emberhut tasks [TEXT] [filters]` | Lists tasks: open ones, unless a filter says otherwise |
| `emberhut task N` | One task: its plan as ticks, what it needs from you, its last activity |
| `emberhut version` | This program's version and platform, and the server it uses (with its version) |
| `emberhut completions SHELL` | A completion script for bash, zsh, fish or PowerShell |

Every command takes `--json`, `--color auto|always|never` and `--server URL` (or
`EMBERHUT_SERVER`), which talks to another server for that one command.

### Asking

```console
$ emberhut ask "what's on today?"
Two things: the release notes are waiting on you, and the build box is low on disk.

$ tail -n 100 /var/log/syslog | emberhut ask "why did the backup fail?"
$ git diff | emberhut ask --room Work "review this"
$ emberhut ask --no-wait "remind me to call the bank at 5"
```

With stdin piped, the piped text goes after the question (or is the question). The answer is
printed as the assistant writes it; what it is doing shows on stderr when stderr is a terminal.
`--wait SECONDS` (600 by default) is how long to wait; with `--json` it prints one object,
`{"room", "message", "answer"}`.

### Chatting

```console
$ emberhut chat --room Work
Chatting in Work. /room NAME moves, /rooms lists them, /quit or Ctrl-D ends.
Work> how far is the release?
Three of five steps are done; the Mac build is next.

Work> /room Main
Now in Main.
```

Lines are edited and recalled as in a shell; the history is kept between runs (`chat-history.txt`
in the CLI's folder, 0600). With stdin piped, each line is one message. `//text` sends `/text`.

### Adding a hut

```console
$ emberhut huts add --qr
Pairing code KQ7M-T2XD  (works once, expires in 10m)
The new hut reaches this server at https://hut.example.com.

On the new computer, in a terminal (macOS, Linux):
  curl -fsSL https://github.com/emberhuthq/emberhut/releases/download/v0.2.0/install-runner.sh | sh -s -- --server https://hut.example.com --pair KQ7M-T2XD
Windows, in PowerShell as an administrator:
  $env:EMBERHUT_SERVER="https://hut.example.com"; $env:EMBERHUT_PAIR_CODE="KQ7M-T2XD"; irm …/install-runner.ps1 | iex
With the runner already installed:
  emberhut-runner install --server https://hut.example.com --pair KQ7M-T2XD
```

`--reach URL` gives the address the new computer reaches the server at, when the server's own
pick (its public address, else the one it listens on) isn't one that computer can reach; the
command warns when the address only reaches the server's own computer. `--qr` adds the shell line
as a QR code. `emberhut huts forget NAME` takes a paired hut off the server: its runner's token
stops working at once (a runner named in the server's own settings is taken out there instead).

### Tasks

```console
$ emberhut tasks --status working,waiting
TASK    STATUS   PLAN  UPDATED  TITLE
T-212   working  3/5   4m ago   Release notes for 0.2
T-123   waiting  –     2h ago   Pick a name for the report (needs you)

$ emberhut tasks --needs-me
$ emberhut tasks report --all --limit 10

$ emberhut task T-212
T-212  Release notes for 0.2
working · Emberhut · updated 4m ago
Plan 3/5 · now: Build the Mac app · about an hour left
  [x] Gather the merged changes
  [x] Write the notes
  [x] Check the links
  [>] Build the Mac app
  [ ] Publish
Last: 4m ago (assistant) Started the Mac build
```

Ticks: `[x]` done, `[>]` doing, `[ ]` to do, `[!]` blocked (with its note), `[-]` skipped;
sub-steps are indented under their step. Filters: `--status todo|working|waiting|done|archived`
(repeat it or separate with commas), `--needs-me`, `--project ID|none`, `--owner NAME`,
`--closed` (only finished ones), `--archived` (only archived ones), `--all` (open or not),
`--limit N`. With no filter on the state, only open tasks are listed.

### Checking a hut

```console
$ emberhut doctor
ok   server    https://hut.example.com answers (38 ms).
ok   tls       HTTPS, with a certificate this computer trusts.
ok   clock     The clock agrees with the server's.
ok   sign-in   This computer is signed in.
warn huts      build-box: disk is 92% full
fail accounts  Work account isn't logged in.
               fix: On build-box, run `claude` and log in (/login).
warn extension No Chrome extension is paired: the assistant can't use your browser.
               fix: Add the extension to Chrome from the desktop app and pair it there.

1 problems, 2 to look at.
```

`doctor` checks that the server answers, TLS (a certificate this computer trusts, or plain HTTP
only to this computer or a private network), this computer's clock against the server's (tokens
expire by the server's clock), the sign-in, each hut's state and warnings, the runners the
server reaches, each account's login and limits, and the Chrome extension's pairing. It exits 1
when a check fails; warnings alone exit 0.

## Scripts

```sh
# Is anything waiting on me?
emberhut tasks --needs-me --json | jq -r '.[] | "\(.key) \(.title)"'

# Alert when a hut goes offline
emberhut status --json | jq -e '[.huts[] | select(.online | not)] | length == 0' > /dev/null \
  || notify-send "A hut is offline"

# Fail a job when the hut has a problem
emberhut doctor --json | jq -e .ok
```

Exit codes:

| Code | Meaning |
|------|---------|
| 0 | Done (and `doctor` found no problem) |
| 1 | Failed: the server refused, or `doctor` found a problem |
| 2 | The command line is wrong |
| 3 | This computer isn't signed in (or no longer is) |
| 4 | The server can't be reached |
| 5 | Not found: a task, a hut or a room |

With `--json`, an error is printed on stdout as `{"error": {"kind", "message", "fix"}}`, where
`kind` is `failed`, `usage`, `signIn`, `unreachable` or `notFound`.

## Completions

```sh
emberhut completions bash > ~/.local/share/bash-completion/completions/emberhut
emberhut completions zsh > "${fpath[1]}/_emberhut"
emberhut completions fish > ~/.config/fish/completions/emberhut.fish
emberhut completions powershell >> $PROFILE
```

## Files

The CLI's folder is `EMBERHUT_CONFIG_DIR` when set; else `~/Library/Application
Support/Emberhut/CLI` on macOS, `%APPDATA%\Emberhut\CLI` on Windows and
`$XDG_CONFIG_HOME/emberhut` (`~/.config/emberhut`) elsewhere. It holds `config.json` (the server,
the machine a pairing link named, where the session is kept), `sessions/` (a session file per
server, when the keychain isn't used) and `chat-history.txt`. The folder is owner-only (0700)
and each file 0600.

## Tests

The unit tests run with the workspace's. The end-to-end tests drive the built binary against a
real `emberhut-server` on a throwaway database, with a scripted agent answering; they need the
server built and named:

```sh
cargo build -p emberhut-server
EMBERHUT_SERVER_BIN=target/debug/emberhut-server cargo nextest run -p emberhut-cli --run-ignored only
```

---
description: The services your ember connects to (model providers, Gmail, Slack, Chrome, your Mac, MCP servers) and what each one is allowed to do.
---

# Connections

Connections are what your ember thinks with, reads and acts through: a model provider, your mail
and chats, your browser, your Mac, and tool servers. Each one does only what it says. You'll find
them under **Settings › Connections**, and the first-run setup's **Show it your world** step shows
which are connected.

## Model providers

Your ember runs through Claude Code on the hut, and thinks with the provider you pick in **Settings
› Your ember › What your ember thinks with** (the **Light it** step of the first-run setup).

| Choice | What it needs |
| --- | --- |
| Claude | An Anthropic API key, paid as you go. Recommended. |
| OpenAI | An OpenAI key and a model. |
| DeepSeek | A DeepSeek key. |
| OpenRouter | An OpenRouter key and a model. |
| Ollama | A local Ollama (0.14 or later) and one of its models. Nothing leaves the hut's computer. |
| Another service | Any OpenAI-style or Anthropic-style service: its address, a key and a model. |

- **Checked, then kept on the hut.** A key is tried with a request that costs nothing, and only
  one that works is saved: a file only your user account can read, sent only to that provider.
- **OpenAI-style services** run through a small bridge inside the hut, since Claude Code speaks
  only Anthropic's API.
- **Several Claude Code logins** on the hut take the lead over a saved provider when you set them
  (see [Accounts](huts.md#accounts)). With nothing saved, Claude Code runs on its own sign-in on
  the hut, if it has one.

## Gmail: read-only

Your ember reads your mail and never sends it: it asks Google only for `gmail.readonly`.

- The hut uses a Google OAuth client of your own. Its id and secret go in the hut's secrets
  folder. Its callback is `/gmail/callback` on the hut's `--public-url`, or `--gmail-callback`.
- Ask your ember to connect Gmail. It gives you a one-time link, good for a day: open it in your
  browser and allow access on Google's screen. The sign-in is saved on the hut, never in a chat.
- The hut reads new mail every 2 minutes, and your ember can search the whole mailbox.

## Slack: posts only after your OK

Your ember reads your Slack and can post as you, but only a message you approved.

- Connect a workspace with a Slack app you install there and its user token. Your ember can give
  you a one-time secret page (it works once, for 24 hours) to paste the token into, so it lands in
  the hut's secrets and never in a chat. An app-level token adds live events.
- **Sending.** The first time your ember wants to post, nothing is sent. You see the chat and the
  exact text, with **Send it** or **Cancel**. Only that OK, for that text, sends it, once. A clear
  "send it" in the chat right after you were shown the text counts too.
- A changed text is a new ask, and a task never sends the same text to the same chat twice.

## Chrome: its own tab group

The OpenSecond extension lets your ember use your real Chrome profiles, with your sign-ins, while
keeping to its own tabs.

- **Its own tabs only.** It works in its blue **OpenSecond** tab group, and in popups or tabs those
  open. Never in password managers, account security pages, the Chrome Web Store, or sites you
  block.
- **No passwords.** It refuses to type into password and one-time-code fields, and refuses paste.
  When a page needs one, your ember hands the browser to you.
- **Final steps wait.** Submit, send, pay, delete and the like wait for your OK.
- **Pause.** From the extension's popup, the pill on the page, or the app: it lets go of every tab
  for up to 10 minutes, then comes back by itself.

To connect a profile, open **Settings › Connections › Chrome profiles**, choose **Add**, and open
the link in that profile. The extension isn't in the Chrome Web Store yet: you load it unpacked
from `chrome://extensions`. On a Mac with OpenSecond Hands, Hands keeps its folder up to date. See
the [extension's README](../apps/extension/README.md).

## OpenSecond Hands: your Mac

OpenSecond Hands is a small helper app on your Mac, and the only program that holds Accessibility
and Screen Recording for your ember.

- **One app at a time, in the background.** Your ember can open an app, read its window, press
  buttons, type and use its menus. Terminal can be looked at, not used. Chrome is refused, since it
  goes through the extension.
- **The whole screen, with your OK.** A bar with **Stop** shows while it does. Touching the mouse
  or keyboard ends it.
- **Calls.** It can record a call: the Mac's sound, and your microphone once you allow it.
- **Lock now.** It can lock your screen.

Hands isn't in the releases yet. You build and install it from the repository with `cargo xtask
bundle-hands`, then point the hut at it (`--mac-helper-url`, `--mac-helper-token-file`). The
[Hands README](../apps/hands/README.md) has the steps and the grants to give.

## Tool servers (MCP) and skills

**Settings › Connections › Tool servers (MCP)** lists every MCP server your ember's session has,
with its state and a switch. Reconnect one that can't connect. **Skills** lists what your ember
knows how to do, each with a switch. A change applies once the room's current turn is over, and
runners get it at their next session. The hut's own tool server has no switch: without it, your
ember can't act.

## Coming later

These aren't built yet:

- **WhatsApp.** Reading your chats, and your ember's own number.
- **Calendar.** Your Mac's calendars and reminders: Hands doesn't read them yet.
- **iMessage and SMS.**
- **The relay**, so your phone reaches your hut from anywhere.
- **The Chrome Web Store** listing for the extension.
- **Signing in with a Claude Pro or Max plan** in the provider picker.

## See also

- [Getting started](getting-started.md)
- [Huts and runners](huts.md)
- [Memory](memory.md)
- [The Mac helper's extension folder](mac-helper.md)
- [ADR 0028: model providers](adr/0028-agent-model-providers.md)
- [ADR 0020: messaging](adr/0020-messaging.md)
- [ADR 0021: the browser and the Mac tools](adr/0021-browser-chrome-and-mac-tools.md)
- [ADR 0023: the browser extension](adr/0023-browser-extension.md)
- [ADR 0024: OpenSecond Hands](adr/0024-mac-helper.md)
- [SECURITY.md](../SECURITY.md)

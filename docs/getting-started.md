---
description: Install Emberhut, give your ember a home, choose what it thinks with, and pair your phone.
---

# Getting started

Emberhut is an open-source personal assistant you run yourself. Your assistant, your ember, lives
on a computer you own (the hut), and you talk to it from the desktop app and the phone app. This
page takes you from download to your first message.

> **Emberhut is in alpha.** Expect rough edges and changes between releases. Your data stays on
> your own hut.

## What works today

- **Works:** the desktop app for macOS and Windows with the hut inside, the phone app in
  testing, pairing, your ember with Claude or another model provider, Gmail (read-only), Slack
  (sends only after you OK them), Chrome in its own tab group, the Mac helper, in-app updates,
  and the hut on its own for Linux, macOS and Windows.
- **Coming:** the beta, the relay (so the phone reaches your hut from anywhere), signed Windows
  builds, and the store apps.

## What you need

- **A computer for the hut.** The desktop app runs the hut for you on macOS 13 or later (Apple
  silicon or Intel) and on 64-bit Windows 10 or 11. You can also run the hut on its own on Linux,
  macOS or Windows, on a computer that stays on.
- **Claude Code on that computer.** Your ember runs through the `claude` command-line tool, so
  install it on the computer the hut runs on. Without it the hut still starts, but your ember
  can't answer.
- **Something for it to think with.** An Anthropic API key, or a key for another provider (OpenAI,
  DeepSeek, OpenRouter), or a local Ollama. See [Connections](connections.md#model-providers).
- **Optional: a phone.** The iPhone and Android apps are in testing and not in the stores yet.

## Install

Every build is a release on [GitHub](https://github.com/emberhuthq/emberhut/releases), and the
[download page](https://emberhut.com/download/) picks the right file for you.

- **macOS:** open `Emberhut-V-macos-universal.dmg` and drag Emberhut onto Applications.
- **Windows:** run `Emberhut-V-windows-x64.msi`. The installer isn't code-signed yet, so check it
  against `SHA256SUMS` first, and choose **More info**, then **Run anyway** if SmartScreen stops it.
- **The hut on its own:** unpack the `emberhut-server` archive for your system.

[Installing Emberhut](install.md) has every file, how to check a download's signature, and how
updates work.

## First run

The desktop app opens on **Set up your ember**: five steps. The first two get it going; the other
three are optional, and you can come back to them later.

1. **Give your ember a home.** Choose **Here, on this computer** (on a Mac, **Here, on this
   Mac**) to run the hut inside the app. The app starts it, pairs itself with it, and you type
   nothing. Choose **On another computer I already set up** if your hut runs elsewhere; you'll
   type a pairing code from it.
2. **Light it.** Pick what your ember thinks with and paste a key, or choose a local Ollama and one
   of its models. The key is checked before it's saved, and it stays on the hut.
3. **Let it reach you.** A QR code to pair your phone. See [Pairing a phone](#pairing-a-phone).
4. **Show it your world.** Tiles for Calendar, Gmail, Slack and Chrome. Chrome can be connected
   from here; the others wait in **Settings › Connections**.
5. **Share your ember.** Where sharing will live. It's an early preview.

When every step is behind you, the app says **Your ember is lit.** Choose **Say hello** to open
the Main room and send your first message.

### Keeping it lit

With the hut inside the app, the first step turns on two switches: **Stays lit when the window is
closed** and **Lights up when you log in**. Change them from the done line's **Change**. On macOS
the hut then runs as a launch agent, and on Linux as a systemd user unit. On Windows it runs only
while Emberhut is open for now. [Huts and runners](huts.md) has the details.

### Running the hut on its own

On a computer that stays on, start the hut, then make a pairing code in a second terminal:

```sh
EMBERHUT_AGENT_COMMAND=claude ./emberhut-server   # serve; Claude Code must be installed
./emberhut-server pair                            # a code that works once, for ten minutes
```

In the desktop app, choose **On another computer I already set up** and type the code. By default
the hut listens on `127.0.0.1:18990`, so only its own computer reaches it. To reach it from other
devices, listen on an address they can reach (`--listen`, or `EMBERHUT_LISTEN`), such as your
home network or a VPN, or give it an HTTPS address of your own. [connect.md](connect.md) explains
the routes, and `emberhut-server --help` lists every setting.

## Pairing a phone

Every device gets in by pairing: a one-time code that works once, for ten minutes.

1. In the desktop app, open **Settings › Devices** and choose **Pair another device**, or use the
   QR code in **Let it reach you**. On the hut's computer, `emberhut-server pair` works too.
2. In the phone app, scan the QR code, paste the pairing link, or type the hut's address and the
   code.

Your phone has to reach the hut over the network. The hut inside the desktop app listens on its
own computer only, so for now your phone reaches it only through an address you set up in front
of it. A hut you run on its own can listen on an address your phone reaches directly. The relay,
which will let your phone reach your hut from anywhere, is coming.

**Settings › Devices** lists every signed-in device, and you can sign any of them out there.

## Connecting your first account

Your model provider is the one connection your ember needs. You picked it in **Light it**; change
it any time in **Settings › Your ember › What your ember thinks with**.

After that, Chrome is the quickest to add: choose **Connect** on its tile, or open **Settings ›
Connections › Chrome profiles** and add a profile. Your ember then works in its own tab group in
that profile. Gmail (read-only) and Slack take a few more steps on the hut.
[Connections](connections.md) walks through each one.

## Where to go next

- [Huts and runners](huts.md): where your ember runs, and how it reaches other machines.
- [Rooms](rooms.md): Main and the other conversations.
- [Tasks and plans](tasks.md): the work you and your ember share.
- [Memory](memory.md): what your ember remembers, and how to correct or forget it.
- [Connections](connections.md): Gmail, Slack, Chrome, your Mac and more.

Found a bug? Report it in [GitHub Issues](https://github.com/emberhuthq/emberhut/issues). Report
security issues as [SECURITY.md](../SECURITY.md) says.

## See also

- [Installing Emberhut](install.md)
- [How a client picks a route](connect.md)
- [Architecture](architecture.md)
- [ADR 0030: the hut inside the app](adr/0030-the-hut-inside-the-app.md)
- [ADR 0028: the agent's model provider](adr/0028-agent-model-providers.md)

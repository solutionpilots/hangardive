<p align="center"><img src="assets/icon.png" width="112" alt=""></p>
<h1 align="center">HangarDive</h1>
<p align="center"><b>An AI agent that works in its own virtual machine on your Mac, not on your desktop.</b></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-blue" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/macOS-15%2B_Apple_silicon-black?logo=apple" alt="macOS 15 or later on Apple silicon">
  <img src="https://img.shields.io/badge/status-early_release-orange" alt="Early release">
</p>

<p align="center">
  <a href="https://github.com/solutionpilots/hangardive/releases/latest/download/HangarDive.dmg"><img src="https://img.shields.io/badge/Download-HangarDive.dmg-0a5bd3?style=for-the-badge&logo=apple" alt="Download HangarDive for macOS"></a>
</p>

<p align="center"><a href="docs/images/desktop.mp4"><img src="docs/images/desktop.gif" width="820" alt="The agent writes a packing list in a text editor on the Linux desktop"></a></p>
<p align="center"><sub>A real job, in real time. Only the start of the machine is sped up. Click for the video.</sub></p>

<p align="center"><a href="docs/getting-started.md">Getting started</a> · <a href="docs/README.md">Documentation</a> · <a href="docs/security.md">Security</a> · <a href="CHANGELOG.md">Changes</a></p>

## Why

Agents that click through your own desktop are fast, often faster than you can follow, and they work with everything you are signed in to. HangarDive gives the agent a computer of its own instead.

- **You keep working.** The agent has its own screen, mouse and keyboard. Jobs go on while your Mac is locked.
- **A mistake on the computer is gone after the job.** By default the machine is thrown away or reset each time. What the agent does on a website or a server stays done, so you decide which of them it reaches, and which folder.
- **Software without an API.** The agent sees the screen and clicks, so it can operate programs that nobody built an interface for.
- **It asks before it matters.** Reading runs by itself. Steps recognised as sending need your click, once or for the rest of the job, and those recognised as paying or deleting need Touch ID. You can make it stricter, or switch the questions off.
- **Your choice of models.** One acts and one checks, from Anthropic, OpenAI, OpenRouter, a compatible service, or Ollama on your own Mac.

## Two ways to work

- **Browser.** Every job gets a fresh machine with nothing but a browser, and it is deleted afterwards. The quickest way for websites.
- **Desktop.** The agent sees the screen of a machine and uses its mouse and keyboard, as you would. So it can operate software that has no interface for agents. Take the ready Linux desktop with one click, or set up a machine of your own and install what you need. It starts from the same state for every job, or keeps everything, as you like.

The agent itself runs outside the machine. It has no access to your clipboard or your open programs, it never moves your mouse, and of your files it reaches only a folder you share with a machine.

## You decide

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/approval-dark.png"><img src="docs/images/approval.png" alt="HangarDive asks before the agent submits a form"></picture>

- **How much it asks.** About everything, only when it matters, or not at all. For the browser and for each machine. With Auto, the default, harmless steps run by themselves, steps that matter need a click, and steps recognised as paying, deleting or account changes need Touch ID or your password.
- **Workspaces.** One for each kind of job in the browser: which sites, which logins, how much it asks, what it is told first, and whether it stays signed in. See [Workspaces](docs/guide/workspaces.md).
- **What a machine reaches.** Nothing, only the names and addresses you list, the internet, or your internal network too. This is enforced outside the machine.
- **Which models.** One acts, a second one checks its steps. From Anthropic, OpenAI, OpenRouter, Ollama on your Mac, or any service with a compatible interface.
- **Your logins.** In the browser the agent can sign in with a login from 1Password or the Apple Keychain. The models get the name of the login, not its values. If a page shows a value again, HangarDive masks it, but not in every form: see [Security](docs/security.md).
- **Take over at any time.** Click into the live view, do a step yourself, give it back.

Claude Code and other programs that speak MCP can hand over jobs, but never approve a step. One press in the settings connects Claude Code or Codex.

## What to expect

The desktop is young. Small jobs in a text editor go well, long ones in a spreadsheet can still go wrong, so look at the result. Machines run Linux for ARM. Windows is planned and does not work yet.

## Install

You need a Mac with Apple silicon, macOS 15 or later, 16 GB of memory and 8 GB of free space, 12 GB more while the Linux desktop is built.

1. Download [HangarDive.dmg](https://github.com/solutionpilots/hangardive/releases/latest/download/HangarDive.dmg) and drag HangarDive to Applications.
2. Open it. The app is signed by SOLUTION PILOTS OU and notarised by Apple, so there is nothing to unlock. macOS may ask once whether you want to open it.

Or build it yourself, with [Node.js](https://nodejs.org) 22.18 or later and Xcode or its command line tools:

```sh
git clone https://github.com/solutionpilots/hangardive && cd hangardive
npm install
scripts/make-app.sh          # builds /Applications/HangarDive.app
```

Open HangarDive and press **Set Up**. It downloads Debian and Chromium and builds the machine for the browser. HangarDive makes that machine again by itself after 30 days, and when an update needs it. The Linux desktop is a second download, when you first choose it. Then choose the two models in the settings, each with the API key of its provider, or start [Ollama](https://ollama.com): HangarDive finds it by itself. For the desktop the agent needs a model that can see pictures.

## Documentation

- [Getting started](docs/getting-started.md): from nothing to the first job
- [Guide](docs/README.md#using-it): jobs, approvals, models, logins, machines, network, other programs, problems
- [Security](docs/security.md): what protects you, what you have to trust, known limits
- [Development](docs/README.md#changing-it): how it is built, tests, releases
- [Changes](CHANGELOG.md)

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? Please read [SECURITY.md](SECURITY.md) first.

## No warranty

HangarDive is free and comes "as is", without warranty of any kind, and as far as the law allows nobody is liable for damage from using it; sections 7 and 8 of the [licence](LICENSE) say this in full. An AI agent makes mistakes. What it does in your accounts, with your approval or where you allowed everything, is your responsibility, so start with something harmless.

## Licence

[Apache 2.0](LICENSE), © 2026 Solution Pilots OÜ. The [icon](assets/LICENSE.md) is not covered by it, and the licence gives no rights to the name HangarDive beyond saying where the software comes from. What else is in the app: [THIRD-PARTY.md](THIRD-PARTY.md).

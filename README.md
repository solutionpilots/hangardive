<p align="center"><img src="assets/icon.png" width="112" alt=""></p>
<h1 align="center">HangarDive</h1>
<p align="center"><b>An AI agent that works in its own virtual machine on your Mac, not on your desktop.</b></p>
<p align="center">Give it a job in plain words. It works in a browser or on a Linux desktop, shows you every step, and by default asks you before steps it recognises as sending, paying or deleting. Claude Code, Codex and other MCP programs can hand it jobs too.</p>

<p align="center">
  <a href="https://github.com/solutionpilots/hangardive/actions/workflows/test.yml"><img src="https://github.com/solutionpilots/hangardive/actions/workflows/test.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="https://github.com/solutionpilots/hangardive/releases/latest"><img src="https://img.shields.io/github/v/release/solutionpilots/hangardive" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-blue" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/macOS-15%2B_Apple_silicon-black" alt="macOS 15 or later on Apple silicon">
  <img src="https://img.shields.io/badge/status-early_release-orange" alt="Early release">
</p>

<p align="center">
  <a href="https://github.com/solutionpilots/hangardive/releases/latest/download/HangarDive.dmg"><img src="https://img.shields.io/badge/Download-HangarDive.dmg-0a5bd3?style=for-the-badge" alt="Download HangarDive for macOS"></a>
</p>

<p align="center"><a href="docs/images/desktop.mp4"><img src="docs/images/desktop.gif" width="820" alt="The agent writes a packing list in a text editor on the Linux desktop and asks before it saves the file"></a></p>
<p align="center"><sub>A real job, in real time, here with a local model as the checker. Only the start of the machine is sped up. Click for the video.</sub></p>

<p align="center"><a href="#try-it">Try it</a> · <a href="#use-it-from-claude-code-codex-and-others">MCP</a> · <a href="#questions">Questions</a> · <a href="docs/README.md">Documentation</a> · <a href="docs/security.md">Security</a> · <a href="CHANGELOG.md">Changes</a></p>

## Try it

You need a Mac with Apple silicon, macOS 15 or later, 16 GB of memory and 8 GB of free space.

1. Download [HangarDive.dmg](https://github.com/solutionpilots/hangardive/releases/latest/download/HangarDive.dmg), open it and drag HangarDive to Applications. Then start HangarDive.
2. Press **Set Up**. It downloads about 350 MB and builds the machine for the browser, which takes a minute or two.
3. Choose two models in the settings: one acts, one checks. We use **Claude Haiku 5.5** with a key from Anthropic and **Jev** with a key from OpenRouter. HangarDive fills them in by itself once both keys are saved. [Other models](docs/guide/models.md), also on your own Mac with Ollama, work too.
4. Give it a first job:

   > Look up on Wikipedia when the Eiffel Tower was finished and how tall it is.

For the Linux desktop, change **On Browser** next to the text field to **Linux desktop** and press **Get** once. That is a second download and needs 12 GB more while it is built.

## Why

Agents that click through your own desktop use your screen, your mouse and everything you are signed in to. HangarDive gives the agent a computer of its own instead.

- **You keep working.** The agent has its own screen, mouse and keyboard. Jobs go on while your Mac is locked.
- **A mistake on the computer is gone after the job.** By default the machine is thrown away or reset each time. What the agent does on a website or a server stays done, so you decide which of them it reaches, and which folder.
- **Software without an API.** The agent sees the screen and clicks, so it can operate programs that nobody built an interface for.
- **It asks before it matters.** Reading runs by itself. Steps recognised as sending need your click, once or for the rest of the job, and those recognised as paying or deleting need Touch ID or your Mac password. It can miss one, so [read what it cannot do](docs/security.md#known-limits). You can make it stricter, or switch the questions off.
- **Your choice of models.** One acts and one checks, from Anthropic, OpenAI, OpenRouter, a compatible service, or Ollama on your own Mac.

## Two ways to work

- **Browser.** Every job gets a fresh machine with nothing but a browser, and it is deleted afterwards. The quickest way for websites.
- **Desktop.** The agent sees the screen of a machine and uses its mouse and keyboard, as you would. So it can operate software that has no interface for agents. Take the ready Linux desktop with one click, or set up a machine of your own and install what you need. It starts from the same state for every job, or keeps everything, as you like.

The agent itself runs outside the machine. It has no access to your clipboard or your open programs, it never moves your mouse, and of your files it reaches only those you give it and folders you share.

## You decide

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/approval-dark.png"><img src="docs/images/approval.png" alt="HangarDive asks before the agent submits a form"></picture>

- **How much it asks.** About everything, only when it matters, or not at all. For the browser and for each machine. With Auto, the default, harmless steps run by themselves, steps that matter need a click, and steps recognised as paying, deleting or account changes need Touch ID or your password.
- **Workspaces.** One for each kind of job in the browser: which sites, which logins, how much it asks, what it is told first, and whether it stays signed in. See [Workspaces](docs/guide/workspaces.md).
- **What a machine reaches.** Nothing, only the names and addresses you list, the internet, or your internal network too. This is enforced outside the machine.
- **Which models.** One acts, a second one checks its steps. From Anthropic, OpenAI, OpenRouter, Ollama on your Mac, or any service with a compatible interface.
- **Your logins.** In the browser the agent can sign in with a login from 1Password or the Apple Keychain. The models get the name of the login, not its values. If a page shows a value again, HangarDive masks it, but not in every form: see [Security](docs/security.md).
- **Take over at any time.** Click into the live view, do a step yourself, give it back.

## Use it from Claude Code, Codex and others

HangarDive has an MCP server, so your coding agent can hand over what needs a browser or a desktop. It gets the answer back, and it can never approve a step: that stays with you.

**Claude Code** and **Codex**: press **Connect** under **Settings, Other programs**, and start sessions that are already open anew. Then ask, for example:

> Use HangarDive to look up which version of Node.js is the current LTS.

The first time, HangarDive asks you whether the program may hand over jobs.

Every other program that speaks MCP over stdio starts this command:

```
/Applications/HangarDive.app/Contents/Resources/app/scripts/hangardive-mcp
```

[Other programs](docs/guide/other-programs.md) has the tools, a configuration to copy and what a program may do.

## What to expect

You can also connect a [computer that exists already](docs/guide/computers.md) over VNC, or a Windows computer over Remote Desktop. It is not isolated and cannot be reset, so every step there asks you.

The desktop is young. Small jobs in a text editor go well, long ones in a spreadsheet can still go wrong, so look at the result. Machines run Linux for ARM. Windows in a machine is planned and does not work yet.

## Questions

**What does it cost?** HangarDive is free. You pay the provider of your models for what a job uses, or nothing with local models.

**What leaves my Mac?** Your job, its steps so far and what the agent sees, as text and pictures, go to the model providers you chose. In the browser, IBANs and card numbers the app recognises in the text of a page are replaced first, unless you switch that off. The app names them before each job. Of a model at an address on your Mac it cannot see whether something there passes it on. Once a day it asks GitHub for a new version, which you can switch off. There is no telemetry and no server of ours in between. See [Security](docs/security.md#what-you-have-to-trust).

**Why a virtual machine and not just a browser profile?** Because the wall is then outside of what the agent and a web page can touch: no shared clipboard, no files but those you give it and folders you share, and a network that is decided on your Mac.

**Does it need my passwords?** No. If a job needs a login, you can release one from 1Password or the Keychain, or take over and sign in yourself.

**Does it run on Intel Macs, Windows or Linux?** No, only on Macs with Apple silicon.

## Build it yourself

With [Node.js](https://nodejs.org) 22.18 or later, [Rust](https://rustup.rs) and Xcode or its command line tools:

```sh
git clone https://github.com/solutionpilots/hangardive && cd hangardive
npm install
scripts/make-app.sh          # builds /Applications/HangarDive.app
```

An app you build yourself does not update itself. An existing HangarDive in Applications goes to the Trash.

## Documentation

- [Getting started](docs/getting-started.md): from nothing to the first job
- [Guide](docs/README.md#using-it): jobs, approvals, models, logins, machines, network, other programs, problems
- [Security](docs/security.md): what protects you, what you have to trust, known limits
- [Development](docs/README.md#changing-it): how it is built, tests, releases
- [Changes](CHANGELOG.md)

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Found a security problem? Please read [SECURITY.md](SECURITY.md) first.

## No warranty

HangarDive is free and comes "as is", without warranty of any kind, and as far as the law allows nobody is liable for damage from using it; sections 7 and 8 of the [licence](LICENSE) say this in full. An AI agent makes mistakes. What it does in your accounts, with your approval or where you allowed everything, is your responsibility, so start with something harmless.

## Licence

[Apache 2.0](LICENSE), © 2026 Solution Pilots OÜ. The [icon](assets/LICENSE.md) is not covered by it, and the licence gives no rights to the name HangarDive beyond saying where the software comes from. What else is in the app: [THIRD-PARTY.md](THIRD-PARTY.md). Other product names belong to their owners. HangarDive is not affiliated with them.

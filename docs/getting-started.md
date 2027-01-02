# Getting started

## What you need

- A Mac with Apple silicon, macOS 15 or later, 16 GB of memory
- 8 GB of free space for the browser, 12 GB more while the Linux desktop is built
- Two models, one that acts and one that checks. Each needs an API key from Anthropic, OpenAI, OpenRouter or a compatible service, or runs in [Ollama](https://ollama.com) on your Mac. For the Linux desktop the first one has to see pictures
- Only to build it yourself: [Node.js](https://nodejs.org) 22.18 or later, and Xcode or its command line tools

## 1. Install the app

Download [HangarDive.dmg](https://github.com/solutionpilots/hangardive/releases/latest/download/HangarDive.dmg), open it and drag HangarDive to Applications.

To check the download first, compare `shasum -a 256 HangarDive.dmg` with `SHA256SUMS` on the [release page](https://github.com/solutionpilots/hangardive/releases).

HangarDive looks for a new version once a day and tells you in the window. Nothing is loaded before you click **Download & Install**. While it loads you see how much is there and about how long it still takes, and **Cancel** stops it. Then HangarDive checks it, and you can restart at once; otherwise it is installed when you quit. If nothing arrives for 30 seconds, it says so and offers **Try Again**. **Skip** leaves this version out until there is a newer one. Under **Settings, Updates** you can switch the daily look off, and **Check Now** looks at once and also offers a version you skipped. Some updates bring a new browser machine: HangarDive then makes it again by itself, which loads about 350 MB and takes some minutes. After the restart a note says that the new version is there and how far the browser is. Until it is ready, no job can start in the browser. The machine is also made again when it is older than 30 days, so that its browser stays current. That begins while no job runs, and you can go on starting jobs meanwhile.

Or build it yourself, in a copy of this repository:

```sh
npm install
scripts/make-app.sh          # builds /Applications/HangarDive.app
```

The app is in English and German. It follows the language of your Mac, German for any German one and English otherwise. To choose yourself, open **Settings** and use **Language** at the bottom of the list on the left.

## 2. Set up the browser machine

Open HangarDive and press **Set Up**. It downloads Debian and Chromium, about 350 MB, and builds the machine for the browser. That takes a minute or two.

<picture><source media="(prefers-color-scheme: dark)" srcset="images/setup-dark.png"><img src="images/setup.png" alt="The first start, with the button Set Up"></picture>

## 3. Choose the models

Open **Settings, Models**, unfold a provider, enter its API key and save. Ollama appears by itself while it runs. Then choose two models:

- **Agent** sees the page and plans the steps.
- **Checked by** judges the steps. Take one of a different family.

[Models](guide/models.md) says which pairs we tried.

## 4. Give it a job

Write what you want and press Return:

> Look up on Wikipedia when the Eiffel Tower was finished and how tall it is.

[![The agent looks something up on Wikipedia, with the live view beside the steps](images/browser.gif)](images/browser.mp4)

<sub>A real job, in real time. Only the start of the machine is sped up. Click for the video.</sub>

When a step matters, it asks you first. [Approvals](guide/approvals.md) says when.

## 5. Try the Linux desktop

For programs that are not websites. Next to the text field, change **On Browser** to **Linux desktop** and press **Get** once. Then write the job as before:

> Open the text editor, write a packing list with five things for a weekend at the sea, and save it as packing.txt in the home folder.

Files saved inside the machine are gone after the job, unless you choose otherwise: see [Machines](guide/machines.md).

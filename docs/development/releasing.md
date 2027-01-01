# Release

`main` takes changes only through pull requests, and the test has to pass. A release is made on GitHub:

1. A pull request raises `version` in `package.json` and `package-lock.json`, gives the changelog a part `## VERSION (DATE)` and updates the Debian image of both machines, see below.
2. After the merge, start **Actions, Release, Run workflow** on `main` and agree to the run. GitHub builds the app, signs it, has Apple notarise it, checks it, [tries the update](#the-update-is-tried-before-there-is-a-draft) and puts the four files into a draft release with the text from the changelog. Without the tick there is no draft, to try the workflow out. The files are signed and notarised all the same, and anybody signed in to GitHub can load them from the run for three days, and the app before signing for one.
3. Look at the draft, change the text if you like, and publish it. That makes the tag.

`npm run test:vm` and `npm run test:app` need real virtual machines and run on a Mac before the merge, not on GitHub.

The workflow, `.github/workflows/release.yml`, uses the environment `release`, which only `main` gets and only after a person agreed. Code from npm runs only in the jobs before and after, which have no secrets, and for the last check, after the keys are gone. The environment holds five:

| Secret | What it is |
|---|---|
| `SIGNING_P12` | The Developer ID Application certificate with its key, as a `.p12` file in base64 |
| `SIGNING_P12_PASSWORD` | The password of that file |
| `NOTARY_KEY` | The text of a team key (`.p8`) of the App Store Connect API, with the role Developer |
| `NOTARY_KEY_ID`, `NOTARY_ISSUER` | The two IDs shown beside that key |

Apple’s cloud does not sign with Developer ID for such an API key, so the certificate has to be there. Only the Account Holder can make one. A fork puts its own team and certificate name into the workflow.

## On your own Mac

`scripts/make-release.sh` builds the app, has it signed with Developer ID and notarised by Apple, and puts it into `dist/HangarDive.dmg`, with everything the app needs to update itself beside it:

```sh
TEAM=ABCDE12345 NOTARY="--keychain-profile PROFILE" scripts/make-release.sh
```

- **Signing** happens in Apple's cloud, unless `SIGN` names a certificate in your keychain, such as `SIGN="Developer ID Application: …"`. In the cloud the key for the certificate stays with Apple and not on the Mac. Xcode has to be signed in with an account that may use cloud-managed Developer ID certificates: the Account Holder, or an Admin with that extra permission in App Store Connect.
- **Notarising** needs its own sign-in. `PROFILE` is stored once with `xcrun notarytool store-credentials PROFILE`. An App Store Connect API key works too: `NOTARY="--key FILE --key-id ID --issuer ID"`.

The script stops if a program inside the app is not signed by the team or lacks the hardened runtime, or if the app would take code from `NODE_OPTIONS` or `--inspect`. `scripts/fuses.ts` switches both off in Electron before signing. Chromium’s `--remote-debugging-port` and `--remote-debugging-pipe`, through which another program could work the windows, are dropped by the app itself when it starts, see `src/app/packaged.ts`. `ELECTRON_RUN_AS_NODE` stays on: `hangardive-mcp` needs it. The app and the DMG both carry Apple's ticket, so macOS can check them without asking Apple. The disk image is signed only with a certificate of your own: the cloud signs apps, not images.

The signed app stays in `dist/release`. Test it before you publish:

```sh
node test/packed.mjs dist/release/HangarDive.app
```

This starts the app that people get, with an empty profile. It checks that the app and its MCP server answer, that neither `NODE_OPTIONS` nor `--inspect` gets anywhere, and that no debugging port or pipe opens. More is not possible from outside. The whole test, with the setup and jobs, runs on a test build that is made and signed in the same way:

```sh
TEST_BUILD=1 NOTARY=none TEAM=ABCDE12345 scripts/make-release.sh
DESKTOP=1 node test/packed.mjs dist/test/release/HangarDive.app
```

A test build differs in the two switches and in its bundle ID. It is never notarised, goes to `dist/test` and no installed HangarDive accepts it as an update. Never upload it.

### The Debian image

`scripts/make-image.sh`, for the browser's machine, and `scripts/make-desktop.sh`, for the Linux desktop, each name one Debian image with `V` and its checksum `SUM`. Update both with a release: take the newest dated folder on [cloud.debian.org](https://cloud.debian.org/images/cloud/trixie/), which keeps the old ones, and from its `SHA512SUMS` the line of `debian-13-generic-arm64-VERSION.tar.xz`. Then build each once on a Mac:

```sh
scripts/build.sh
HD_WORK="$PWD/.work/pin" scripts/make-image.sh
HD_WORK="$PWD/.work/pin" scripts/make-desktop.sh
```

An old image works, but then every build loads more packages. A new `scripts/make-desktop.sh` also makes the ready desktop of people who update count as old: it is built again for their next new machine.

## Updates

The app finds new versions by itself. Upload these four files to the release, with exactly these names: `HangarDive.dmg`, `HangarDive.zip`, `update.json` and `SHA256SUMS`. The tag has to be `v` and the version in `package.json`. A release is offered to everybody as soon as it is the latest one, so upload the files while it is still a draft.

`update.json` names the version, its ZIP with checksum and the oldest macOS it runs on. The app looks once a day, also over restarts: `last-look` in its folder says when it last found nothing new. It reads the one of the latest release, compares, and then loads by the `update.json` beside the ZIP, so that a release published in between changes nothing. See `src/app/updates.ts`. The app loads the ZIP itself, into the folder `update` beside its settings, as Electron's updater says nothing between start and end. If the checksum is right, the updater gets the ZIP and an `update.json` for it from there, as `file:` addresses, and macOS installs it only if it is signed by the same team. It is deleted there afterwards, and what is left of it at the next start. `last-version` says which version ran last, for the note after an update. A fork sets `FEED` and `DOWNLOAD` to its own addresses.

`test/update.mjs` tries it with two signed builds and a server on this Mac: the progress and **Cancel**, installing on quit, the Restart button and the note afterwards, a new version with a wrong signature, and a damaged file. `OLD` may be a version from before the progress, such as a test build of 0.4.0; then only what it can do is tried. Both are test builds. Make them in copies of the repository, with another `name` in `package.json` than the installed app has, a different `version` each, and:

```sh
TEST_BUILD=1 BUNDLE_ID=com.example.updatetest NOTARY=none FEED=http://127.0.0.1:47631/latest/update.json DOWNLOAD=http://127.0.0.1:47631/new TEAM=ABCDE12345 scripts/make-release.sh
node test/update.mjs OLD/dist/test NEW/dist/test
```

## The update is tried before there is a draft

After signing, the job `update` takes the published release that the app’s update address leads to, checks its `HangarDive.zip` against its `SHA256SUMS`, installs it on a fresh Mac and lets it update itself to the version just signed: the app finds it, **Download & Install** loads it, **Restart Now** installs it, and the app opens again. The new version then has to be the one that was signed, pass `codesign` and `spctl`, look for updates at the same address, ask the old version’s provider for its models with the key that was saved, answer over MCP, and stay open. If a step fails, the log names it and shows what the app and the installer said, and there is no draft. There is also no draft if no published release is found.

The app is not changed for this and has no switch for it. It looks for updates on github.com, as that address is built into it. On that runner, `/etc/hosts` leads github.com to a server of the test, with a certificate that only this runner trusts. The server answers only the exact addresses of this repository and version, and only programs on that runner. The download, its checksum, the check of the signature and the installation are the app’s and macOS’s own. Up to 0.5.0 the updater of macOS loads the file, from 0.6.0 on the app does.

The two buttons are pressed through macOS accessibility, as the published app takes no debugger. Before that, the key has to be saved once. That is done through Chromium’s debugging port, which versions up to 0.6.0 still open. For a newer old version, 0.6.0 saves the key and is then replaced by it.

`test/release-update.ts` changes the system it runs on, so it refuses to run anywhere but in this job on a runner that GitHub hosts. The job has no secrets.

To try two published versions without signing anything, start **Actions, Release, Run workflow** on any branch and fill in **from** and **to**, such as `0.4.0` and `0.5.0`. Only this job runs then.

## Without an Apple team

`scripts/make-dmg.sh` makes the same DMG without a developer signature. Other Macs open that app only after **Open Anyway** in **System Settings, Privacy & Security**. With a Developer ID certificate in your keychain, pass it as `SIGN="Developer ID Application: …"`.

Keychain entries belong to the program that made them, by its signature. With a build signed for one Mac only, macOS may ask again for access after every new build.

## The window of the DMG

`scripts/dmg.sh` packs the app for both scripts. The picture is `scripts/dmg/background.svg`, drawn at 640 × 400 points in two sizes and put together as `background.tiff` with `tiffutil -cathidpicheck`. `scripts/dmg/window.dmg` is the finished window without the app: 640 × 428, the app at 172, 214 and Applications at 468, 214, each 112 points large. The app is copied into this volume, because Finder does not find the picture on another one. To change it, make a DMG with the Python tool `dmgbuild` and these numbers in the format UDRW, take the app out, and convert it to ULFO. Look at the window afterwards: a missing picture gives no error.

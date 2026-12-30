# Release

`scripts/make-release.sh` builds the app, has it signed with Developer ID and notarised by Apple, and puts it into `dist/HangarDive.dmg`, with everything the app needs to update itself beside it:

```sh
TEAM=ABCDE12345 NOTARY="--keychain-profile PROFILE" scripts/make-release.sh
```

- **Signing** happens in Apple's cloud, so the key for the certificate stays with Apple and not on the Mac. Xcode has to be signed in with an account that may use cloud-managed Developer ID certificates: the Account Holder, or an Admin with that extra permission in App Store Connect.
- **Notarising** needs its own sign-in. `PROFILE` is stored once with `xcrun notarytool store-credentials PROFILE`. An App Store Connect API key works too: `NOTARY="--key FILE --key-id ID --issuer ID"`.

The script stops if a program inside the app is not signed by the team or lacks the hardened runtime, or if the app would take code from `NODE_OPTIONS` or `--inspect`. `scripts/fuses.ts` switches both off in Electron before signing. `ELECTRON_RUN_AS_NODE` stays on: `hangardive-mcp` needs it. The app and the DMG both carry Apple's ticket, so macOS can check them without asking Apple. The disk image itself has no signature, only the ticket: the cloud signs apps, not images.

The signed app stays in `dist/release`. Test it before you publish:

```sh
node test/packed.mjs dist/release/HangarDive.app
```

This starts the app that people get, with an empty profile. It checks that the app and its MCP server answer, and that neither `NODE_OPTIONS` nor `--inspect` gets anywhere. More is not possible from outside. The whole test, with the setup and jobs, runs on a test build that is made and signed in the same way:

```sh
TEST_BUILD=1 NOTARY=none TEAM=ABCDE12345 scripts/make-release.sh
DESKTOP=1 node test/packed.mjs dist/test/release/HangarDive.app
```

A test build differs in the two switches and in its bundle ID. It is never notarised, goes to `dist/test` and no installed HangarDive accepts it as an update. Never upload it.

Look at `V` and `SUM` in `scripts/make-image.sh`, too. They name the Debian image that the browser's machine starts from. An old one works, but then every setup loads more packages. Take a newer one from [cloud.debian.org](https://cloud.debian.org/images/cloud/trixie/), which keeps the old ones, and set up the machine once with it.

## Updates

The app finds new versions by itself. Upload these four files to the release, with exactly these names: `HangarDive.dmg`, `HangarDive.zip`, `update.json` and `SHA256SUMS`. The tag has to be `v` and the version in `package.json`. A release is offered to everybody as soon as it is the latest one, so upload the files while it is still a draft.

`update.json` names the version, its ZIP with checksum and the oldest macOS it runs on. The app looks once a day, also over restarts: `last-look` in its folder says when it last found nothing new. It reads the one of the latest release, compares, and then loads by the `update.json` beside the ZIP, so that a release published in between changes nothing. See `src/app/updates.ts`. Then Electron's updater loads the ZIP and installs it only if it is signed by the same team. A fork sets `FEED` and `DOWNLOAD` to its own addresses.

`test/update.mjs` tries it with two signed builds and a server on this Mac: installing on quit, the Restart button, and a new version with a wrong signature. Both are test builds. Make them in copies of the repository, with another `name` in `package.json` than the installed app has, a different `version` each, and:

```sh
TEST_BUILD=1 BUNDLE_ID=com.example.updatetest NOTARY=none FEED=http://127.0.0.1:47631/latest/update.json DOWNLOAD=http://127.0.0.1:47631/new TEAM=ABCDE12345 scripts/make-release.sh
node test/update.mjs OLD/dist/test NEW/dist/test
```

## Without an Apple team

`scripts/make-dmg.sh` makes the same DMG without a developer signature. Other Macs open that app only after **Open Anyway** in **System Settings, Privacy & Security**. With a Developer ID certificate in your keychain, pass it as `SIGN="Developer ID Application: …"`.

Keychain entries belong to the program that made them, by its signature. With a build signed for one Mac only, macOS may ask again for access after every new build.

## The window of the DMG

`scripts/dmg.sh` packs the app for both scripts. The picture is `scripts/dmg/background.svg`, drawn at 640 × 400 points in two sizes and put together as `background.tiff` with `tiffutil -cathidpicheck`. `scripts/dmg/window.dmg` is the finished window without the app: 640 × 428, the app at 172, 214 and Applications at 468, 214, each 112 points large. The app is copied into this volume, because Finder does not find the picture on another one. To change it, make a DMG with the Python tool `dmgbuild` and these numbers in the format UDRW, take the app out, and convert it to ULFO. Look at the window afterwards: a missing picture gives no error.

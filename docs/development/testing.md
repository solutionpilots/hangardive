# Run and test

```sh
npm install
scripts/build.sh             # the Swift programs
scripts/make-image.sh        # the VM image, in .work; again after each change in guest/
npm start

export CHROMIUM=/path/to/Chromium   # a Chromium or Chrome for Testing, for npm test
npm test                     # rules, jobs, models, logins, network (needs swiftc), real browser without VM
npm run test:vm              # the real VM and its network
HD_DESKTOP=IMAGE node --test test/machine-net.test.ts   # root in a real machine tries to get past its network, see network.md
npm run test:app             # the whole app with the real VM, and the pages for machines with stand-ins
TEST_BUILD=1 scripts/make-app.sh /tmp/hd && node test/packed.mjs /tmp/hd/HangarDive.app   # the built app from an empty start
```

A **test build** can be driven from outside with `--inspect`, which the tests need. The app for other people cannot, see [Release](releasing.md). A test build has a bundle ID of its own, so it is not taken for HangarDive, and `make-dmg.sh` refuses to pack one.

`npm test` also runs on GitHub for every pull request, see `.github/workflows/test.yml`. The tests with a virtual machine do not.

Tests never use your settings, keys or 1Password. `test:app` briefly stores one made-up login in your Keychain and removes it.

To compare checking models: `KEY=… node test/judge/bench.ts ADDRESS MODEL [decides]`. This costs money with a paid provider.

## The documentation

`scripts/check-docs.py` finds links that lead nowhere, and pages and pictures that nothing links to.

`scripts/make-pictures.mjs` takes the pictures and films in `docs/images` from a test build of the app, with an empty profile and real models. Run it again when the windows change, and look at every picture before you commit it.

# Release

`scripts/make-dmg.sh` builds the app and puts it into `dist/HangarDive.dmg`, with its checksum in `dist/SHA256SUMS`. Without `SIGN` the app has no developer signature: other Macs open it only after **Open Anyway** in the system settings. That is how 0.1.0 is made.

With a Developer ID certificate that step goes away:

```sh
SIGN="Developer ID Application: …" scripts/make-dmg.sh
xcrun notarytool submit dist/HangarDive.dmg --keychain-profile PROFILE --wait
xcrun stapler staple dist/HangarDive.dmg
(cd dist && shasum -a 256 HangarDive.dmg > SHA256SUMS)      # stapling changes the file
spctl -a -t open --context context:primary-signature -v dist/HangarDive.dmg
```

`PROFILE` is stored once with `xcrun notarytool store-credentials PROFILE`. Only the Account Holder of the Apple developer team can create a Developer ID certificate.

Signing with the hardened runtime is tested with a development certificate: that app passes `test/packed.mjs`. Notarising and opening it on another Mac are not tried yet. Run `test/packed.mjs` on every signed app before you publish it.

Keychain entries belong to the program that made them, by its signature. With a build signed for one Mac only, macOS may ask again for access after every new build.

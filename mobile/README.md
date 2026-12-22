# Rolla for iPhone and Android

The phone viewer ([phone/](../phone/README.md)) as an app. It is the same interface, built from the same
code, shipped inside the app with [Capacitor](https://capacitorjs.com). Videos still come straight from
the computer; everything that is remembered is remembered there.

What the app adds to the page:

- It is on the Home Screen like any app, and stays paired. There is no address to lose.
- It opens at once with a copy of the library, and can be browsed while the computer is off.
- It scans the pairing code itself, keeps its key in the Keychain or Keystore, turns the screen
  sideways for full screen, and keeps it on while a video plays.
- It has a small sample library, to look around in without a computer.

| Part | Where |
|---|---|
| The interface: screens, player, connection | `../phone/src/` |
| What the app gives it | `src/main.ts` |
| The sample library, and its generated videos | `src/sample.ts`, `src/sample-content.json`, `sample-media.mjs` |
| iPhone: Keychain, scanner, full screen | `ios/App/App/RollaNative.swift`, `ScannerViewController.swift`, `RollaViewController.swift` |
| Android: Keystore, scanner, full screen | `android/app/src/main/java/one/rolla/app/` |

It needs iOS 17.1 (the first with Managed Media Source, which playback uses) or Android 8.

## Build it

Once, in the repository's root and then here: `npm ci`. Then, after every change to the interface:

```bash
npm run sync
```

That builds `www/` and copies it into both projects. `www/`, the copies and the iPhone icon are
generated and never committed.

- **iPhone:** open `ios/App/App.xcodeproj` in Xcode, or build from a terminal. If Xcode waits on a
  Keychain question while fetching packages, add `-packageAuthorizationProvider netrc`: the packages are
  public and need no login.
- **Android:** open `android/` in Android Studio, or `./gradlew :app:assembleDebug` with Java 21.

To use a phone server on your own computer, start it as [phone/README.md](../phone/README.md#run-it-locally)
says and build with `ROLLA_PHONE_URL=http://127.0.0.1:8787`. The simulator reaches it. It has no camera:
type the code, or open the link with `xcrun simctl openurl booted 'rolla://pair?server=…#pair=…'`.

`.github/workflows/mobile.yml` compiles both apps for every change. Getting them into the stores is in
[STORE.md](STORE.md).

## Versions

The app and Rolla on the computer are updated apart. They say which protocol they speak when they
connect (`PHONE_PROTOCOL` in `src/shared/phone-pairing.ts`): a new request that an older computer doesn't
know must be allowed to fail, and `OLDEST_PHONE_PROTOCOL` is raised only when an old app can't work at
all, since it stops people until they update.

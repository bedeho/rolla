# Rolla for iPhone and Android

The only way to watch on a phone. The interface is in [phone/src/](../phone/README.md), shipped inside the
app with [Capacitor](https://capacitorjs.com). Videos come straight from the computer; everything that is
remembered is remembered there.

- Sign in once with the email of your Rolla account, or scan or type a code from your computer.
- It connects to several computers: your own, and others with a code. It shows one library at a time.
- It says why a library can't be reached: the computer is asleep, Rolla is closed, or there is no network.
  Then it shows only that and what to do about it, until the library is back. A video plays on with what has
  arrived first, and goes on from the same place afterwards.
- On the iPhone it can send an alert when the computer goes away and when it is back, also while it is closed
  ([phone/README.md](../phone/README.md#alerts)).
- It opens at once with a copy of the library, while it connects.
- On Android, the code DEMO-2026 opens a small sample library, without a computer.
- It scans the code itself, keeps its sign-in and keys in the Keychain or Keystore, turns the screen
  sideways for full screen, and keeps it on while a video plays.

| Part | Where |
|---|---|
| The interface: screens, player, connection | `../phone/src/` |
| Its styles | `assets/app.css` |
| What the app gives it | `src/main.ts` |
| Android's sample library | `../phone/src/demo.ts`, texts and pictures in `demo/`, videos made by `build-demo.mjs` |
| iPhone: Keychain, scanner, full screen, alerts | `ios/App/App/RollaNative.swift`, `ScannerViewController.swift`, `RollaViewController.swift` |
| Android: Keystore, scanner, full screen | `android/app/src/main/java/one/rolla/app/` |

It needs iOS 17.1 (the first with Managed Media Source, which playback uses) or Android 8.

## Build it

Once, in the repository's root and then here: `npm ci`. Then, after every change to the interface:

```bash
npm run sync
```

That builds `www/` and copies it into both projects. `www/`, the copies, the sample library's videos
(`android/demo/`) and the iPhone icon are generated and never committed.

The build needs the addresses of the servers your Rolla uses. Put them in `.env`, at the top of the
repository, once:

- `ROLLA_PHONE_URL=https://…`, the phone server. Without it, the app only scans codes: **Type a code** and
  signing in need it.
- `ROLLA_CREDITS_URL=https://…`, the credits server, which has the accounts. Without it, nobody can sign in
  with their email, and the quiz has no **Report question**, which sends the question to that server's owner.

- **iPhone:** open `ios/App/App.xcodeproj` in Xcode, or build from a terminal. If Xcode waits on a
  Keychain question while fetching packages, add `-packageAuthorizationProvider netrc`: the packages are
  public and need no login.
- **Android:** open `android/` in Android Studio, or `./gradlew :app:assembleDebug` with Java 21.

To use a phone server on your own computer, start it as [phone/README.md](../phone/README.md#run-it-locally)
says and build with `ROLLA_PHONE_URL=http://127.0.0.1:8787`. To sign in as well, run the credits server
beside it and add its address: it writes the emailed codes to its log. The simulator reaches it. It has no camera:
type the code, or open the link with `xcrun simctl openurl booted 'rolla://pair?server=…#pair=…'`.

### The sample library

Google's reviewers must be able to use the whole app at any time, without a computer. So the Android app has
two short drawn lessons inside it: tap **Type a code** and type `DEMO-2026`. No computer ever shows that
code: it has an O and a 0 in it, which a computer's codes leave out. The code is no secret, and Google Play's
description gives it: Google allows no hidden features, and an app must work the same for its reviewers as for
everyone.

It answers the same requests as a computer (`PhoneRpc`), so a request added there needs an answer in
`demo.ts` too, which the type check asks for. The iPhone app has no sample library: there, the code is like any
wrong one.

### Put it on your iPhone

```bash
npm run iphone
```

From this folder, on a Mac with Xcode. It builds what is checked out, signs it with the Apple Development
certificate in your Keychain, and installs it over the Rolla on your iPhone, which stays signed in and keeps
its libraries. Unlock the phone, and connect it with a cable or to the Mac's Wi-Fi: the command waits for it.
With several iPhones, add the name: `npm run iphone -- "My iPhone"`.

- It says which commit it installs, and warns when `main` has newer changes to the app. The version stays
  the same.
- The first time, connect the phone with a cable and press Run once in Xcode, which registers the phone and
  makes the certificate. Do that again if signing fails: what it is signed with expires after a year.
- Alerts need the Push Notifications capability, which Apple gives only to teams in the paid Apple Developer
  Program. The command has Xcode ask for it. With a free team, build without: `ROLLA_NO_ALERTS=1 npm run iphone`.

### Builds on GitHub

`.github/workflows/mobile.yml` compiles both apps for every change, and keeps the builds from `main` for 90
days: on GitHub, Actions > Mobile, open a run, then Artifacts.

- **Android:** unzip it and open the `.apk` on the phone. Every run signs with a new throwaway key, so remove
  the Rolla that is there first, and sign in again.
- **iPhone:** the `.ipa` is unsigned, and an iPhone refuses it until it is signed with your own certificate.
  `npm run iphone` is simpler.

Getting them into the stores is in [STORE.md](STORE.md).

## Versions

The app has its own version, apart from Rolla on the computer, and iPhone and Android share it. Set it in
`package.json` alone, from this folder:

```bash
npm version 1.1.0 --no-git-tag-version
```

That updates the Xcode project too, and Android reads it when it builds. CI fails if they differ. Any change
to the code after a version is out in either store needs a new version, even for one platform: the other
then skips that number. Build numbers are separate, one per store, and go up with every upload
([STORE.md](STORE.md#builds)). Versions that are out are tagged `mobile-v1.1.0`; plain `v1.1.0` tags release
Rolla for the computer.

The app and Rolla on the computer are updated apart. They say which protocol they speak when they
connect (`PHONE_PROTOCOL` in `src/shared/phone-pairing.ts`): a new request that an older computer doesn't
know must be allowed to fail, and `OLDEST_PHONE_PROTOCOL` is raised only when an old app can't work at
all, since it stops people until they update.

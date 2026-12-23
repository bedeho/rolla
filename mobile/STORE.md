# Getting the app into the stores

Nothing here is automated: accounts, agreements and submissions are the owner's to do.

## Before anything else

1. **Deploy the phone server from `main`** and release a Rolla with the new pairing. An older server
   ignores the app's outcome reports, and an older Rolla shows no code the app can use.
2. Accounts: Apple Developer Program (US$99 a year), Google Play Console (US$25 once). A new personal
   Google account must first run a closed test with 12 testers for 14 days in a row; an organisation's
   account need not.
3. The privacy policy both stores ask for is [docs/PRIVACY.md](../docs/PRIVACY.md), on a public address.

Check the fees and rules above on the stores' own pages when you start: they change.

## Try it on real phones first

The simulator can't show these, so they are untested until someone does:

- scanning the code with the camera, on both
- the iPhone's question about devices on the local network: play over Wi-Fi with it allowed, then refused
- mobile data at one end, and a network that allows no direct connection
- a long video with the screen left alone, a phone call in the middle, and coming back an hour later
- Android at all: it is only compiled so far

## Builds

1. Set the version as [README.md](README.md#versions) says, if this is a new one.
2. Raise the build number of the store you are uploading to, for every upload: **Build** in Xcode (for the
   whole target, not one configuration), or `versionCode` in `android/app/build.gradle`.
3. Merge that into `main`, and build from there: `NODE_ENV=production npm run sync`, then:

- **iPhone:** in Xcode, choose the team under Signing, then Product > Archive > Distribute. Test with
  TestFlight first.
- **Android:** in Android Studio, Build > Generate Signed App Bundle. Use Play App Signing, and keep the
  upload key out of the repository.

When a version is out in a store, tag the commit it was built from (once, if both stores have the same
code). The tag starts no release: it records what people have.

```bash
git tag mobile-v1.0.0 <commit> && git push origin mobile-v1.0.0
```

When a store page is live, put its address in `IOS_APP_PAGE` or `ANDROID_APP_PAGE` in
[phone/wrangler.toml](../phone/wrangler.toml): the page behind the QR code then links to them.

## The listing

- **Name:** Rolla
- **Subtitle:** Your instructionals, on the mats
- **Category:** Sports
- **Description:**

  > Watch your own jiu-jitsu instructionals on your phone, straight from your computer.
  >
  > Rolla on your Mac, Windows or Linux computer keeps your library. This app plays it at the gym or on
  > the sofa: scan a code once and everything you own is there, with chapters, subtitles and the place
  > you stopped. Star a technique on your phone and it is starred on your computer.
  >
  > Videos go directly from your computer to your phone, encrypted. There is no account and no upload.
  > Your computer must be on with Rolla open, and some networks don't allow a direct connection.
  >
  > Rolla is free and open source. You need Rolla on a computer; a small sample library lets you look
  > around first.

- **Screenshots:** only of the sample library, or of footage whose owner agreed. No other instructionals'
  covers or names.

## Notes for the reviewer

> Rolla plays videos from the user's own computer, where the free, open-source Rolla desktop app runs. To
> review it without a computer, tap "No computer nearby? Look around a sample library" on the first
> screen. All features work there: browsing, search, favourites, playback, subtitles and quizzes.
>
> To review it with a computer: install Rolla from https://rolla.one, click Phone in its top bar, and scan
> the code. There is no account and no login. The app sells nothing, downloads no videos and doesn't
> browse the web. The camera is used only to scan that code. The local network is used to stream from the
> user's computer when both are on the same Wi-Fi.

## The privacy forms

- **Apple:** Diagnostics > Other Diagnostic Data, not linked to the user, not used for tracking, for
  Analytics. That is the daily count of how connections turn out; `PrivacyInfo.xcprivacy` says the same.
- **Google:** App info and performance > Diagnostics, collected, not shared, encrypted in transit, not
  optional. No account, so no account deletion page is needed.
- **Encryption (Apple):** only the encryption in iOS itself (HTTPS and WebRTC), so
  `ITSAppUsesNonExemptEncryption` is false.

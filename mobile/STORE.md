# Getting the app into the stores

Nothing here is automated: accounts, agreements and submissions are the owner's to do.

## Before anything else

1. **Deploy the phone server from `main`** and release a Rolla with the new pairing. An older server
   ignores the app's outcome reports, and an older Rolla shows no code the app can use.
2. Accounts: Apple Developer Program (US$99 a year), Google Play Console (US$25 once). A new personal
   Google account must first run a closed test with 12 testers for 14 days in a row; an organisation's
   account need not.
3. The privacy policy both stores ask for is <https://rolla.one/privacy>, made from
   [docs/PRIVACY.md](../docs/PRIVACY.md) whenever the website is published. The app links to that file in Settings.
4. The key that signs what goes to Google Play: run `npm run upload-key` in this folder, once. It keeps the
   key and its password in `~/.private_keys/rolla` and gives the GitHub repository you cloned from a copy to
   sign with. Back that folder up.
5. **A contact address.** Apple's support page must lead to real contact details. rolla.one has GitHub and
   Discord, but no address.

The app asks before it counts a connection (Apple's guideline 5.1.1(ii)) and before a transcript goes to
OpenAI (5.1.2(i)), and both can be changed in its Settings. Keep it so: nothing new may be sent without asking.

The rules here were read on the stores' own pages on 23 December 2026. Check them when you start: they change.

## Try it on real phones first

The simulator can't show these, so they are untested until someone does:

- scanning the code with the camera, on both
- the iPhone's question about devices on the local network: play over Wi-Fi with it allowed, then refused
- mobile data at one end, and a network that allows no direct connection
- a long video with the screen left alone, a phone call in the middle, and coming back an hour later
- Android at all: it is only compiled so far
- the iPhone app on an iPad, where Apple's reviewers may open it: pairing, and a video over the whole screen

## Builds

1. Set the version as [README.md](README.md#versions) says, if this is a new one.
2. Raise the build number of the store you are uploading to, for every upload: **Build** in Xcode (for the
   whole target, not one configuration), or `versionCode` in `android/app/build.gradle`.
3. Merge that into `main`, and build from there:

- **iPhone:** `NODE_ENV=production npm run sync`, with the phone server's address set
  ([README.md](README.md#build-it)): it says where typed codes are looked up. Then in Xcode, choose the team under Signing, then Product > Archive > Distribute. Test with
  TestFlight first.
- **Android:** on GitHub, Actions > Android store build > Run workflow. The run keeps the signed bundle for
  14 days: download it, unzip it and upload the `.aab` to Play Console, with Play App Signing.

When a version is out in a store, tag the commit it was built from (once, if both stores have the same
code). The tag starts no release: it records what people have.

```bash
git tag mobile-v1.0.0 <commit> && git push origin mobile-v1.0.0
```

When a store page is live, put its address in `IOS_APP_PAGE` or `ANDROID_APP_PAGE` in
[phone/wrangler.toml](../phone/wrangler.toml): the page behind the QR code then links to them, and so do
the Phone dialog and Get started in every Rolla that has them, without a new release.

## The listing

| | App Store | Google Play |
|---|---|---|
| Name (30 characters) | Rolla: BJJ Instructionals | Rolla: BJJ Instructionals |
| Short text | Subtitle (30): Your own library, on the mats | Short description (80): Watch your own jiu-jitsu instructionals, straight from your computer. |
| Keywords (100 bytes) | jiu jitsu,grappling,no gi,technique,video player,chapters,subtitles,quiz,martial arts,wrestling | none |
| Category | Sports | Sports |
| Support | https://rolla.one | https://rolla.one, and a contact email, which is shown |
| Privacy policy | the address above | the address above |
| Copyright | 2026 and the owner's name | none |
| Price | Free, no purchases | Free, no purchases, no ads |

**Description**, for both. Leave the other store's phones out of it: Apple turns down texts that name Android.

> Watch your own jiu-jitsu instructionals on your phone, straight from your computer.
>
> Rolla on your Mac, Windows or Linux computer keeps your library. This app plays it at the gym or on
> the sofa: scan a code once and everything you own is there, with chapters, subtitles and the place
> you stopped. Star a technique on your phone and it is starred on your computer.
>
> Videos go directly from your computer to your phone, encrypted. There is no account and no upload.
> Your computer must be on with Rolla open, and some networks don't allow a direct connection.
>
> Rolla is free and open source. You need Rolla on a computer, from rolla.one.

## Pictures

Only of footage whose owner agreed: no other instructionals' covers, names or stills.

| | Needed |
|---|---|
| iPhone | 1 to 10 of 1320 x 2868 (Pro Max), and the same of 1206 x 2622 (Pro): Apple's page is unclear which of the two it requires |
| iPad | None: the app is for iPhone only. Reviewers may still open it on an iPad, where it runs as an iPhone app |
| Android phone | 2 to 8, at least 1080 wide, no longer than 2.3 times the width |
| Google Play icon | 512 x 512 PNG, at most 1 MB |
| Google Play feature graphic | 1024 x 500, JPEG or PNG without transparency |

The iPhone's icon is in the build.

## The review

The app shows nothing without a computer that runs Rolla, and reviewers can't approve what they can't see:
it is the most common reason Apple gives for sending an app back. So give both stores:

- **A video**, on an address that stays up: a real phone being paired, the library, a video playing with its
  chapters and subtitles, a quiz, and Settings.
- **These notes**, with the video's address filled in:

> Rolla plays videos from the user's own computer, where the free, open-source Rolla desktop app runs. This
> video shows it all on a real phone: [address]
>
> To try it: 1. Install Rolla on a Mac from https://rolla.one and open it. 2. Add any video file as an
> instructional. 3. Click Phone in the top bar, then "Turn on phone viewing". 4. In this app, tap "Scan the
> code" and scan the code on the Mac. The video is in the library and plays.
>
> There is no account and no login. The app sells nothing, downloads no videos and doesn't browse the web.
> It asks before it counts how connecting went, and before a video's transcript goes to OpenAI for quizzes.
> The camera is used only to scan that code. The local network is used to stream from the user's computer
> when both are on the same Wi-Fi.

Apple also asks for a contact: name, email and phone number.

## The forms

**App Store Connect**

- **App privacy:** Diagnostics > Other Diagnostic Data, not linked to the user, not used for tracking, for
  Analytics. That is the daily count of how connections turn out; `PrivacyInfo.xcprivacy` says the same.
- **Encryption:** only the encryption in iOS itself (HTTPS and WebRTC), so `ITSAppUsesNonExemptEncryption`
  is false and nothing is asked.
- **Age rating:** nothing on the list is in the app. No unrestricted web access, no content from other
  users. Read the question about contests: it names trivia quizzes, and the watch quiz is one person's own check.
- **Content rights:** the app shows the user's own videos and contains none.
- **Digital Services Act:** say whether you are a trader. A trader's address, phone and email are shown in the EU.

**Play Console**

- **Data safety:** App info and performance > Diagnostics, collected, not shared, encrypted in transit, optional
  (the app asks first). No account, so no account deletion page is needed.
- **App access:** some of it needs a computer: the notes above.
- **Content rating:** the questionnaire. **Target audience:** 18 and over, or 13 and over, never children.
- **Ads:** none. **Advertising ID:** not used. **News, government, financial and health features:** none.
- **Trader status**, as above.
- New apps must target Android 16 (API 36), which this one does.

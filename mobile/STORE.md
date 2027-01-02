# Getting the app into the stores

Nothing here is automated: accounts, agreements and submissions are the owner's to do.

## Before anything else

1. **Deploy the phone server from `main`** and release a Rolla with the new pairing. An older server
   ignores the app's outcome reports, and an older Rolla shows no code the app can use.
2. Accounts: Apple Developer Program (US$99 a year), Google Play Console (US$25 once). On Google Play, Rolla is
   published by the owner's company, Arevo AS: see [The Google Play account](#the-google-play-account).
   On the App Store it is published from the owner's personal account, so their own name is shown as the seller.
3. The privacy policy both stores ask for is <https://rolla.one/privacy>, made from
   [docs/PRIVACY.md](../docs/PRIVACY.md) whenever the website is published. The app links to that file in Settings.
4. The key that signs what goes to Google Play: run `npm run upload-key` in this folder, once. It keeps the
   key and its password in `~/.private_keys/rolla` and gives the GitHub repository you cloned from a copy to
   sign with. Back that folder up.
5. **A contact address.** Apple's support page must lead to real contact details: a legal address, an email
   address or a phone number. It is privacy@rolla.one, under Community on rolla.one. Google
   Play shows an email address and sends it a code first. Check that mail to both arrives.

**From 1.2.0, the app has accounts:** people sign in on the phone with their email address, which makes an account if
the address has none.

- The new servers and Rolla 0.3.20 for the computer are out since 1 January 2027. Rolla 0.3.19 and older can't connect
  phones any more, as it has no account to show them. Rolla 0.3.20 works with the app that is out (1.1.0) by code. Its
  Phone dialog also tells people to sign in on the phone, which they can only do with 1.2.0.
- When 1.2.0 is out, say on the website and in the README that people sign in on the phone: until then they say to scan.
- Build with both addresses, `ROLLA_PHONE_URL` and `ROLLA_CREDITS_URL`, or the app has no email sign-in.
- **Both stores want a way to delete the account in the app**
  ([Apple, 5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/#5.1.1),
  [Google](https://support.google.com/googleplay/android-developer/answer/13327111)): Settings > Delete account, and on
  the page that waits for a computer, from where Settings can't be reached. Google also wants a web page to ask from,
  without the app: <https://rolla.one/privacy>, under "Deleting your account".
- Apple wants [a demo account or a demo mode](https://developer.apple.com/app-store/review/guidelines/#2.1) when an app
  has a login, and Google sign-in details that can be used again, without a code by email. An account alone shows
  nothing: the library is on a computer. Both apps have [the sample library](README.md#the-sample-library) for this, the
  iPhone's from 1.2.0. **One thing in Apple's text isn't met:** it allows a demo mode in place of an account "with prior
  approval by Apple", which nobody has asked for. Signing in isn't needed for anything the sample library shows, and a
  reviewer can sign in with an address of their own, so the notes below say both.

The app asks before it counts a connection (Apple's guideline 5.1.1(ii)) and before a transcript goes to
OpenAI (5.1.2(i)), and both can be changed in its Settings. Keep it so: nothing new may be sent without asking.

An AI writes the quiz questions, and Google wants [a way to report what an AI made](https://support.google.com/googleplay/android-developer/answer/13985936)
without leaving the app. Its rule is about content made from a person's prompts, so it may not cover Rolla, but each
question has **Report question** from version 1.1.2. It goes to the credits server, which emails it to the owner: read
those emails. The build needs `ROLLA_CREDITS_URL`, or there is no button.

The rules here were read on the stores' own pages on 25 December 2026. Check them when you start: they change.

## The Google Play account

An **organisation** account, for Arevo AS. [The test with 12 testers for 14 days](https://support.google.com/googleplay/android-developer/answer/14151465)
and the check that you own an Android phone are only for personal ones.

[What Google asks for](https://support.google.com/googleplay/android-developer/answer/13628312):

- The company's **D-U-N-S number**, which it has. The name and address in the Google payments profile must match
  Dun & Bradstreet's exactly, so check there first that they are still right.
- An official document for the company, and the owner's government ID.
- The company's phone number and website. Google may ask for proof that the website is yours, through Search Console.
- A contact name, email and phone number for Google, and an email and phone number to show. The email is
  post@arevo.no: Google wants one that belongs to the company. It sends each a code, and
  [again whenever a phone number is changed](https://support.google.com/googleplay/android-developer/answer/10841920).
- **Trader status**, at once ([what counts](https://support.google.com/googleplay/android-developer/answer/17594752)).
  Having a D-U-N-S number, running the app as a business, and meaning to earn from it all point to a trader. This is the
  owner's to decide, and a false "non-trader" can close the account. A trader is also asked for a link to the app's terms
  of service, which Rolla doesn't have.

People see the company's legal name, D-U-N-S number, address, email and phone number on Google Play.

## Try it on real phones first

The simulator can't show these, so they are untested until someone does:

- scanning the code with the camera, on both
- signing in with an email address, and with the computer asleep: the phone should say so
- a code for a device that keeps its own progress, on a phone that is not on your Wi-Fi, then turning sharing on for it under **Edit** while it plays
- the iPhone's question about devices on the local network: play over Wi-Fi with it allowed, then refused
- mobile data at one end, and a network that allows no direct connection
- a long video with the screen left alone, a phone call in the middle, and coming back an hour later
- Android at all: it has only run in an emulator
- the iPhone app on an iPad, where Apple's reviewers may open it: pairing, and a video over the whole screen

## Builds

1. Set the version as [README.md](README.md#versions) says, if this is a new one.
2. Raise the build number of the store you are uploading to, for every upload: **Build** in Xcode (for the
   whole target, not one configuration), or `versionCode` in `android/app/build.gradle`.
3. Merge that into `main`, and build from there:

- **iPhone:** `NODE_ENV=production npm run sync`, with the phone server's address set
  ([README.md](README.md#build-it)): it says where typed codes are looked up. Then in Xcode, choose the team
  under Signing, then Product > Archive > Distribute. Test with TestFlight first. With `xcodebuild` in a terminal
  instead, keep Homebrew out of `PATH`: with its `rsync` there, `-exportArchive` stops with "Copy failed".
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
| Name (30 characters) | Rolla Jiu-Jitsu (from 1.1.0) | Rolla: BJJ Instructionals |
| Short text | Subtitle (30): Your own library, on the mats | Short description (80): Watch your own jiu-jitsu instructionals, straight from your computer. |
| Keywords (100 bytes) | jiu jitsu,bjj,grappling,no gi,technique,video player,chapters,subtitles,quiz,martial arts,wrestling | none |
| Category | Sports | Sports |
| Support | https://rolla.one/#community | https://rolla.one, and post@arevo.no, which is shown |
| Privacy policy | the address above | the address above |
| Copyright | 2026 and the owner's name | none |
| Price | Free, no purchases | Free, no purchases, no ads |

**Description**, for both. Leave the other store's phones out of it: Apple turns down texts that name Android.

> Watch your own jiu-jitsu instructionals on your phone, straight from your computer.
>
> Rolla on your Mac, Windows or Linux computer keeps your library. This app plays it at the gym or on
> the sofa: sign in with the email you use in Rolla, or scan a code, and everything you own is there,
> with chapters, subtitles and the place you stopped. Star a technique on your phone and it is starred on
> your computer. With a code, it connects to another computer with Rolla too.
>
> Videos go directly from your computer to your phone, encrypted, and are never uploaded. An account is free
> and has no password.
> Your computer must be on with Rolla open, and some networks don't allow a direct connection.
>
> Rolla is free and open source. You need Rolla on a computer, from rolla.one.

One more paragraph at the end, for [the sample library](README.md#the-sample-library). Keep it there: neither store
allows hidden features ([Apple, 2.5.19](https://developer.apple.com/app-store/review/guidelines/#2.5.19)).

> Want to look around first? Tap "Type a code" and type DEMO-2026. A small sample library opens, no computer
> needed.

**Name on the App Store.** It can only change with a new version, under App Information, and whether a name is
free shows only when it is saved. "Rolla" and "Rolla BJJ" are both held by other accounts (tried on 29 December
2026), though a search of the store in five countries showed no app with either name. "Rolla Jiu-Jitsu" was accepted. Under the icon the app is
called Rolla, whatever its name in the store.

**What's New** in 1.2.0. On Google Play, which has no older version yet, leave it out. Only the iPhone has alerts:

> • Sign in with your email. No need to scan a code any more.
> • Connect to more than one computer, and switch between them.
> • See why a library can't be reached: the computer is asleep, or Rolla is closed.
> • Get an alert when your computer can't be reached, and when it is back.
> • Recommendations on Home.
> • Report a quiz question that is wrong or offensive.
> • Look around without a computer: type the code DEMO-2026.
>
> Update Rolla on your computer first: this version needs 0.3.20 or newer.

## Pictures

Only of footage whose owner agreed: no other instructionals' covers, names or stills. Sign in by email before taking
them: with a code, the top of the page shows the computer's name.

| | Needed |
|---|---|
| iPhone | 1 to 10 of 1206 x 2622 or 1179 x 2556 (Pro, and iPhone 15), which Apple's page lists as required. Add 1320 x 2868 (Pro Max) if App Store Connect asks: further down, the same page seems to require those. More than half must show the app in use. From April 2027, apps built with the iOS 27.1 SDK or later also need iPhone Duo pictures |
| iPad | None: the app is for iPhone only. Reviewers may still open it on an iPad, where it runs as an iPhone app |
| Android phone | 2 to 8, at least 1080 wide, no longer than 2.3 times the width |
| Google Play icon | 512 x 512 PNG, at most 1 MB |
| Google Play feature graphic | 1024 x 500, JPEG or PNG without transparency |

The iPhone's icon is in the build.

## The review

The app's own libraries need a computer that runs Rolla, and reviewers can't approve what they can't see: it is the
most common reason Apple gives for sending an app back. So both stores get the sample library's code first.

**Google Play** turned version 1.0.0 down on 28 December 2026 for this, with the notes and the video below. It wants
[a way in that works at any time and can be used again](https://support.google.com/googleplay/android-developer/answer/15748846),
which a computer's code, good for ten minutes, is not. The Android app therefore has a sample library with a code
of its own, from version 1.1.1 (version code 2, never sent in: 1.1.2, code 3, was). Never send in an app without it, or change the code without changing
these texts. After a rejection, [Google asks](https://support.google.com/googleplay/android-developer/answer/2477981)
to fix everything first, leave the rejected bundle out of the new release on every track that had it (the internal test
too), and press Send for review, since nothing is sent by itself. Under Sign-in details, give:

> No computer, account or password is needed.
>
> 1. Open Rolla. 2. Tap "Type a code". 3. Type DEMO-2026 and tap Continue.
>
> A sample library opens: two silent drawn lessons, with search, stars, chapters, subtitles, full screen and quiz questions, the first after 20 seconds, each with "Report question".
>
> Only with a computer: your own library, by email or code, and being asked before AI writes quizzes and before connections are counted.
>
> The code always works, any number of times, also offline.

Version 1.1.2 went in with the buttons' old names, **Type the code** and **Pair**. It may be 500 characters long. Say what the sample library leaves out: Google forbids misleading its reviewers.

**Apple** approved 1.0.0 and 1.1.0 without the sample library, with a video and notes that asked the reviewer to install
Rolla. From 1.2.0 it gets:

- **These notes.** Apple's limit is 4000 bytes, and it wants new features described one by one, not in general
  ([2.3.1](https://developer.apple.com/app-store/review/guidelines/#2.3.1)). Under Sign-in required, leave the box off:
  the app can be used without.
- **The video** of a real iPhone being paired and playing a video from the computer. Apple asks for a video filmed with a
  camera, "not a screen recording", when an app needs hardware, and doesn't say whether a computer counts. This one is a
  screen recording of version 1.0.0, and the notes say so. A new version in App Store Connect keeps the notes but not the
  attachment: attach the video again.

> TO TRY THE APP, no computer, account or password is needed:
> 1. Open Rolla. 2. Tap "Type a code". 3. Type DEMO-2026 and tap "Continue".
> A sample library opens, inside the app: two short drawn lessons (no sound), with search, favourites, the player,
> chapters, subtitles, full screen and quiz questions, the first after 20 seconds. The code always works, also offline,
> and is the same for everyone: the App Store description gives it.
>
> What the sample library can't show is what needs a computer with Rolla: several libraries, alerts, and the questions
> the app asks, before it counts how connecting went, before it sends alerts and before a video's transcript goes to
> OpenAI for quizzes.
>
> THE APP plays videos from the user's own computer, where the free, open-source Rolla desktop app runs. It is for
> people who train Brazilian jiu-jitsu and own instructional videos, so they can watch them away from their computer.
> It is free, with no purchases and no ads, and works the same in every country.
>
> NEW IN 1.2.0
> - Signing in by email, with a code sent to the address. It is our own account system, with no other logins. Any
> address works, also without a computer: the app then waits for one. An account isn't needed with a code.
> - Deleting the account: in Settings, or under "Delete account" on the page that waits for a computer.
> - Several computers: a code from another computer with Rolla adds its library. On that computer, its owner chooses
> whether the phone shares progress and favourites with it or keeps its own.
> - Why a library can't be reached, such as a sleeping computer.
> - Alerts when the user's own computer can't be reached and when it is back. The app asks first, and works without.
> - Recommendations on Home, from the user's own library.
> - "Report question" under each quiz question, since an AI writes them. It sends the question to us.
> - The sample library.
>
> WITH A COMPUTER: 1. Install Rolla on a Mac from https://rolla.one and open it. 2. Add any video file as an
> instructional. 3. Click Phone in the top bar, then "Sign up": any email address, a code arrives at once. Click
> "Turn on phone viewing" if it is shown. 4. In this app, sign in with the same address. Or click "Add a device" on the
> Mac, give it a name, click "Next", and scan or type the code in this app. The video is in the library and plays.
>
> The attached video shows version 1.0.0 on a real iPhone 15 beside Rolla on a Mac. It is a recording of both screens.
> Connecting looks different now; the library and the player work the same.
>
> The app downloads no videos and doesn't browse the web. The camera only scans the code. The local network is used to
> stream when both are on the same Wi-Fi.
>
> Outside services: our small servers at Cloudflare keep the accounts, introduce the phone to the computer and send the
> alerts, through Apple. They never see the videos. Public servers of Cloudflare and Google tell each its network
> address. OpenAI writes the quiz questions: the computer asks it, not this app, and only after the person agrees.
>
> Tested on: version 1.2.0 on iPhone 18 Pro Max and iPad Pro 13-inch in Apple's Simulator. Version 1.0.0 on iPhone 15
> with iOS 27.2.1.

Apple also asks for a contact: name, email and phone number.

## The forms

**App Store Connect**

- **App privacy:** six types, none used for tracking; 1.1.0 had only the two for Analytics. **New in 1.2.0, linked to
  the user**, for App Functionality: Contact Info > Email Address, and Identifiers > User ID, which is the handle, both
  with signing in, and Identifiers > Device ID, which is the address alerts are sent to. Not linked to the user, for
  Analytics: Diagnostics > Other Diagnostic Data is the daily count of how connections turn out. Usage Data > Product
  Interaction is the count of taps on "Tell me when this network works". `PrivacyInfo.xcprivacy` says the same.
  **Also new in 1.2.0:** User Content > Customer Support, for App Functionality, not linked to the user. It is a reported
  quiz question, which Apple calls "data generated by the user during a customer support request". No name, email address or
  account goes with it. The server keeps a scrambled network address, only to limit how many come from one place.
- **Push notifications:** turn on Push Notifications for the app's identifier in the Apple Developer account
  (Certificates, Identifiers & Profiles > Identifiers), or a build with alerts can't be signed for the store.
- **Encryption:** only the encryption in iOS itself (HTTPS and WebRTC), so `ITSAppUsesNonExemptEncryption`
  is false and nothing is asked.
- **Age rating:** from 1.2.0, **Cartoon or Fantasy Violence: Infrequent**, for the two drawn sample lessons: Apple's
  [examples](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions)
  name "animated human wrestling". That makes the rating 9+ in place of 4+. Nothing else on the list is in the app. No
  unrestricted web access. Content from other users: no, as Apple means "the broad distribution of content created by
  users", and a code opens one computer to one phone. Contests: no, as they "allow users to compete with one another",
  and the watch quiz is one person's own check.
- **Content rights:** the app shows the user's own videos, and, with a code, those on another computer, which can be another person's. The only ones it contains are the sample library's two drawn lessons, which are Rolla's own.
- **Mac and Apple Vision Pro:** both are on until you turn them off, under Pricing and Availability. Turn them
  off: the app isn't tested there, and the Mac has its own Rolla. The iPad can't be turned off.
- **Digital Services Act:** say whether you are a trader. A trader's address, phone and email are shown in the EU.

**Play Console**

Under Monitor and improve > Policy and programs > App content:

| Form | Answer |
|---|---|
| Privacy policy | https://rolla.one/privacy |
| Ads | No |
| Sign-in details | Parts are restricted: the app needs a code. Give DEMO-2026 and the notes for Google Play above |
| Target audience | 18 and over only. Google says 13 to 17 may count as children in some countries. Leave "Restrict minor access" off |
| Content rating | An app, not a game. **Yes** to rated content inside the app itself, for the two drawn sample lessons: violence against people, realistic, shown close up, no blood, nobody defenceless. It is mild sport grappling, but Google counts "even mild combat action". **Yes** to online content, for the quiz questions written by AI: they describe grappling in text only. No to the rest: no chat, purchases, gambling or location. On 29 December 2026 this gave PEGI 12, Teen in North America and 16 in Germany |
| Data safety | Below |
| Health | No health features: it records what was watched, not training. The form is asked of every app |
| Financial, government, news | None |
| Advertising ID | Not used |
| Trader status | Confirm the account's answer for this app |

**Data safety.** Collected: yes. Encrypted in transit: yes. Accounts: yes, by email with a one-time code, and they can be deleted in the app. The link for asking to delete an account: https://rolla.one/privacy.

| Data type | Collected | Shared | Required or optional | Purpose |
|---|---|---|---|---|
| App info and performance > Diagnostics | Yes | No | Required | Analytics |
| Device or other IDs | Yes | No | Required | Analytics; Fraud prevention, security, and compliance |
| App activity > App interactions | Yes | No | Optional | Analytics |
| App activity > Other actions | Yes | No | Optional | App functionality |
| Personal info > Email address | Yes | No | Optional | Account management; App functionality |
| Personal info > User IDs | Yes | No | Optional | Account management; App functionality |

- **Diagnostics** is Google's scanner (the phone's model, speed, errors) and Rolla's count of how connecting went.
  Rolla asks before its own, but nothing turns the scanner's off, so the answer is Required.
- **Device or other IDs** is [Google's scanner](https://developers.google.com/ml-kit/android-data-disclosure).
  That page says the data isn't passed to third parties, hence "No" under Shared. It is also the scrambled network
  address kept with a reported question, which limits how many come from one place.
- **App interactions** is the count of taps on "Tell me when this network works".
- **Other actions** is a reported quiz question.
- **Email address** and **User IDs** are the account's address and handle. Optional, since a code opens a library without them.
- **Left out:** videos, the library and the phone's name, which go encrypted from end to end between the phone and the
  person's own computer. Network addresses, which pass through to make the connection, are not kept then and are
  never used to tell where someone is.

Change these answers and [docs/PRIVACY.md](../docs/PRIVACY.md) together: Google wants them to agree.

New apps must target Android 16 (API 36), which this one does.

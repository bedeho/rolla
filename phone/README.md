# Rolla phone server and viewer

Watch the library on the computer running Rolla (macOS, Windows or Linux) from a phone, iPhone or
Android, at home or away, with nothing set up on the router. The phone uses the Rolla app
([mobile/](../mobile/README.md)), which has the viewer in `phone/src/` inside it. This folder also has
the server that introduces the two. **Prototype.**

## How it works

1. In Rolla on the computer, **Phone** in the top bar turns phone viewing on, and lists the devices. There
   are two ways in, and each phone gets a key of its own from the computer over the encrypted connection,
   never through this server (`src/shared/phone-pairing.ts`, `src/main/phone-devices.ts`):
   - **Signing in on the phone**, with the email address of the computer's Rolla account and the code
     emailed to it (`phone/src/sign-in.ts`, `account.ts`). The phone and the account's computers meet in
     the account's room (`/signal/account`). Each shows its session, which this server asks the credits
     server about, and that is all that vouches for the phone: this server is trusted here, which it is
     not with a code. So the computer shows a notice of each phone that came this way, and removing
     one also ends its session.
   - **A code for one device**, made with **Add a device**, good for 24 hours and used once. The phone joins
     a room named after a hash of that code. Scanned, the QR code also holds a long random token, in the
     part after `#`, which browsers never send to a server, and both sides sign with it. Typed, whoever
     has the eight letters can use them: nobody compares a number. The phone shows whose library the code
     opens before it uses it.

   The app keeps its account and keys in the Keychain (iPhone) or encrypted by the Keystore (Android).
   A code from Rolla 0.3.6 or older (`#k=`) holds one key for every phone: it still works, listed as one
   shared link. Scanned with the phone's own camera, the QR code opens a small page here
   (`phone/public/`), which opens the app with the code or says where to get it. Nothing plays in the
   browser.
2. **Each device shares progress with the computer, or keeps its own.** The person chooses as they add it,
   and can change it at any time under **Edit**, however the device came in; one that signs in shares to
   begin with. At most ten devices can be added with codes, codes not used yet and phones that signed in
   included. One that keeps its own sees the library and plays it, and nothing else: `TO_WATCH` in
   `src/main/phone-rpc.ts` lists what it may ask for. It isn't told what was watched, starred or answered
   on the computer, nor labels of one's own, and gets no quizzes, which would cost the computer's owner.
   What is watched and starred on it is kept on it (`phone/src/own-progress.ts`), and the computer shows
   that it is connected or watching, not which video. The answer to `hello` says which of the two it is.
   When that changes, the computer hangs up, and the phone connects again at once and carries on with the
   other progress, also in the middle of a video. Neither is added to the other, and the phone's own is
   there again when sharing is turned off.
   The app holds any number of libraries, one for each computer (`phone/src/libraries.ts`), and shows one
   at a time.
   **Removing a phone is final.** The computer forgets its key and ends its sign-in, which the phone
   server then hangs up on, and the account's other computers let go of it too, one that was off or
   asleep as soon as it connects. A phone that came with a code before it signed in tells its computers
   so in the account's room, or its sign-in would bring it straight back. What a phone may have is
   decided in Rolla's main process at every request (`src/main/phone-viewer.ts`), by the exact id of a
   phone that was let in.
3. Only a computer signed in to a Rolla account may connect phones. It shows this server its session,
   which the server asks the credits server about (`CREDITS` in `wrangler.toml`) and keeps nowhere. A
   computer without one waits outside the room, and a phone that looks for it there is told that its
   owner has to sign up, which the phone says. A phone that came with a code needs no account. If the
   credits server doesn't answer, the computer is let in: an account is no reason for a phone to stop
   working. Signing in on a phone then has to wait.
4. Let in, both sides meet in a room. Each device that came with a code has one of its own, so it never
   learns where the others meet the computer, and once removed can't even tell whether it is on. Phones
   that signed in share one, named after the computer's secret. A phone knows the library by a hash of
   that room's name, so it is the same library however the phone came to it. The room only passes a WebRTC
   offer and answer between the two. Each side signs its own description with that phone's key, so neither
   the server nor anyone who learns the room's name can come between them. The first request (`hello`)
   says which version each side speaks: a phone too old for the computer is told to update.

   **Older versions.** Phone app 1.1.2 and older knows no devices that keep their own progress. Rolla lets
   one in with a code if the device is to share progress, in the shared room, which is how that app knows a
   library; otherwise it says to update the app, and the code stays good. Rolla 0.3.19 and older shows codes
   that last ten minutes, with a number to compare on both screens when one was typed. The app still does
   that with them.
5. The phone then talks to the computer directly, over an encrypted WebRTC connection: on the same
   Wi-Fi it stays on the Wi-Fi, and away from home it crosses the internet when the two networks
   allow it. Library requests go over one data channel; each video and cover gets a channel of its
   own.
6. Videos are converted on the computer from any point (`src/main/playback-stream.ts`) and played
   with Media Source Extensions, the web standard, or Apple's Managed Media Source on iPhone, which
   has only that. The phone grants the computer bytes as it plays, so the computer converts only
   about 90 seconds ahead.
7. The player's quality menu offers Auto, 360p to 1080p, and Original (the file's own video, sent
   unconverted when it is H.264). Which of these a computer offers depends on that computer: the
   first time a phone asks, Rolla tests the encoders its ffmpeg has, hardware ones included, and
   offers a quality only if something there can make it in time (`src/main/playback-quality.ts`).
   Auto starts where it last settled, steps down when the video is about to run out, and steps up,
   where the buffered video ends, once the connection has plenty to spare.
8. The player has what Rolla's own player has, short of chat, the Quizzes page and diagrams: chapters on the
   timeline and in an outline across every volume, previous and next chapter, also by swiping the
   picture, which moves with the finger as the next one comes in (`phone/src/swipe.ts`), each chapter
   carrying on where it was left off, the chapter and volume over the picture, subtitles from the
   transcript, speeds from 0.25× to 2×, the next volume playing on its own, a star and a viewed mark on each chapter, and the questions asked while watching
   (after each chapter or at random moments, set for each instructional in the player's settings,
   with the results and what to watch again). The computer writes and keeps the questions and
   answers, so the phone and Rolla's window share them. Turned sideways, or in full screen, it
   is the whole screen.
   It also says how far into the whole instructional this is, apart from the video's timeline, and
   what comes next: a block for each chapter (for each video when there are no chapters), the next
   one with a picture from the computer (`src/main/chapter-stills.ts`; Rolla 0.3.13 and older send
   none), a notice in a chapter's last ten seconds, and a page at the end of a volume that offers
   the parts answered wrong again. Rolla's own player does the same in full screen, where its
   outline is out of view. Both follow the rules in `src/shared/watch-path.ts`.
   Dragging along the timeline shows a picture of the moment under the finger, from the same sheets
   as in Rolla's own player (`src/shared/timeline-preview.ts`). They are not kept on the phone. Rolla
   0.3.16 and older send none: the chapter and the time show without one.
9. The library has three pages. **Home** has what to carry on with (the chapter it was left at, and
   how far into that video), favourites, what was watched lately, what to watch next judging by that,
   what was added lately, and the technique areas. The phone works the suggestions out itself, from the
   labels of what was watched (`src/shared/recommend.ts`).
   **Library** has the structure of Rolla's Instructionals page: instructors, techniques, academies
   and people's own labels, each opening to a list that can be narrowed, filtered by progress and
   sorted, and a search across all of it. **Favourites** has the starred instructionals and chapters.
   Tapping an instructional opens the player where it was left off, at the next video if that one was
   finished, or at the first one not watched yet, with its volumes and chapters below
   (`src/shared/watch-next.ts`). The phone app is updated apart from Rolla, so it also works with a
   Rolla too old to send the labels: it then lists the library without them and says to update.
10. There is one watch state, kept on the computer, and Rolla's window and every phone that shares progress have it in common:
   what was watched, where each instructional was left off (so **Continue watching** carries on
   from another device) and each chapter in it, favourite instructionals, chapter stars and viewed marks, and the player's
   speed and subtitle settings (`src/main/watch-state.ts`). A change on any of them is sent to the
   others as it happens: the computer sends `{"event":"changed"}` on each phone's rpc channel.

| Part | Where |
|---|---|
| This server: signaling rooms, outcome count, the page behind the QR code | `phone/` (Cloudflare Worker + Durable Objects) |
| The viewer's screens | `phone/src/app.ts`; the first ones, before there is a library: `phone/src/sign-in.ts` |
| The libraries on a phone and the account it is signed in to | `phone/src/libraries.ts`, kept as `phone/src/saved.ts` says |
| The account's room, and what the phone asks the credits server | `phone/src/account-room.ts`, `phone/src/account.ts` |
| A code, scanned or typed | `phone/src/pair-link.ts` |
| The progress of a phone that keeps its own | `phone/src/own-progress.ts`, `phone/src/watch-state.ts` |
| Why a library can't be reached, in words | `phone/src/status.ts` |
| Whether a computer is there, as this server sees it | `phone/src/presence.ts` |
| The phone's side of the connection | `phone/src/connection.ts` |
| The Android app's sample library, in place of a computer | `phone/src/demo.ts` ([mobile/README.md](../mobile/README.md#the-sample-library)) |
| Reporting a quiz question to the Rolla team | `phone/src/report.ts`, sent by `mobile/src/main.ts` |
| What the viewer needs from the app | `phone/src/platform.ts`, `mobile/src/main.ts` |
| The protocol both sides share | `src/renderer/src/phone-link.ts` |
| How a computer or phone shows its session, what it is told, and why a computer is away | `src/shared/phone-signal.ts` |
| Codes, keys and links | `src/shared/phone-pairing.ts` |
| The devices, what each may have, and letting in a new one | `src/main/phone-devices.ts` |
| Why a connection failed, and the outcome reports | `src/shared/phone-outcome.ts` |
| The computer's side: settings, keep-awake, hidden host window, byte streams | `src/main/phone-viewer.ts` |
| What a phone may ask, checked | `src/main/phone-rpc.ts` |
| The shared watch state, and who is told of a change | `src/main/watch-state.ts` |
| The hidden host page that does the WebRTC work on the computer | `src/renderer/phone-host.html`, `src/renderer/src/phone-host.ts` |
| The dialog in Rolla | `src/renderer/src/phone-viewer.tsx` |
| The app's store buttons, QR code and pictures in Rolla | `src/renderer/src/phone-app.tsx`, `src/shared/phone-apps.ts` |

## When a phone can't connect directly

There is **no relay (TURN) yet**, so a phone and a computer whose networks don't allow a direct
connection can't connect at all. The signature of that case: both reach the signaling room, but no
pair of their addresses works, and WebRTC's connection state turns to `failed`.

The phone then says why, worked out from the addresses (ICE candidates) each side offered
(`diagnoseFailure`):

| Cause | What the candidates show | What the phone suggests |
|---|---|---|
| `same-network-isolated` | Both behind the same public address | The network keeps devices apart (guest Wi-Fi): use the usual Wi-Fi or mobile data |
| `phone-network-blocks` / `host-network-blocks` | That side found no public UDP address | That network blocks it: use another network, or the same Wi-Fi |
| `phone-strict-nat` / `host-strict-nat` / `both-strict-nat` | That side got a different public port from each STUN server | That network gives a new address per connection: try Wi-Fi, or the same Wi-Fi |
| `no-reply` | Both look reachable, but nothing answered | Check the computer's firewall (advice for macOS, Windows or Linux), or a VPN on the phone |

Rolla's dialog shows the same cause for that phone for two minutes. The phone also has a **Tell me if
that changes** button here, which adds one to a count and sends nothing else. If a relay is offered one
day, `RELAY_PAGE` in `wrangler.toml` turns that button into a link to it (`GET /status`).

## Counting outcomes

To learn how often a relay would be needed before paying for one, the phone, if its owner allowed it when
asked after pairing (`phone/src/consent.ts`), reports each
connection's outcome through its signaling room: `local-network`, `direct`, `relay`, `failed` with its
cause, or `computer-offline` when the computer stayed away for 15 seconds. With it go the kind of
computer (`mac`, `windows`, `linux`), of phone (`ios`, `android`) and of network (`wifi`,
`mobile` or `unknown`). The `ConnectionStats` Durable Object keeps a count
per day of those fields, and how many asked for a relay, and nothing else: no addresses, rooms, names or
library details. A room accepts at most four reports per phone connection. Rolla's dialog says this
before phone viewing is turned on.

A computer that is off is not a failure a relay would fix, so compare `failed` with the connections that
worked, by `client` and `network`.

To read the count, set a token and ask for it:

```bash
cd phone && npx wrangler secret put STATS_TOKEN
```

```bash
curl -H "Authorization: Bearer $STATS_TOKEN" "https://<worker address>/stats?days=30"
```

Cloudflare keeps what the Worker prints and its errors (`[observability]` in `wrangler.toml`):
search them in the dashboard under the Worker's Logs. It keeps no log of each request, which would
hold the caller's network address. With the `SENTRY_DSN` GitHub secret set (the
same one the credits server uses), errors also go to Sentry, tagged `worker: phone`, with room names
replaced by `:room` and no headers or addresses.

Without `STATS_TOKEN`, `/stats` is not served. For `wrangler dev`, copy `phone/.dev.vars.example` to
`phone/.dev.vars` (git-ignored) and fill it in. The viewer's settings are listed in
[docs/CONFIGURATION.md](../docs/CONFIGURATION.md#phone-viewer).

## Is the computer there?

A phone can only reach the computer while it is awake and Rolla is open. So that it can say why not,
the computer tells its room before it goes: `asleep`, `closed` (Rolla was quit) or `off` (phone viewing
was turned off). One that stops answering pings without a word, for `HOST_SILENT_SECONDS`, is
`offline`. The room tells its phones at once, and remembers the reason and the time until the computer
is back or for `ROOM_MEMORY_DAYS`. A computer that is done with a room, because a code ran out, a device
was removed or all phones were unpaired, says so (`ended`), which is remembered as long. A removed
device's own room is told when the computer next connects, if it couldn't be at the time. Nothing else about a room is kept. `GET /status/<room>`
says the same to a phone that has several libraries and is connected to one of them. A room's name is
known only to its computer and the phones it let in. That is also anyone who was let in once, so a name
alone is no claim to be the computer: one without an account isn't heard while the computer is there,
and one with another account, or whose account couldn't be checked, can't take its place
(`phone/src/presence.ts`).

While phone viewing is on, Rolla stops the computer from going to sleep when idle (Electron's power save
blocker, on macOS, Windows and Linux). The display can still turn off. **Always reachable**, in the Phone
dialog, also opens Rolla when the person logs in to the computer, without a window
(`src/main/login-item.ts`), and has Rolla ask before it quits. Nothing is changed in the computer's login
items until the person turns it on, and turned off it stops both: the computer is then kept awake only
while a phone is watching. A laptop with its lid closed usually still sleeps, and nothing here turns on a
computer that is off.

## Run it locally

```bash
cp phone/.dev.vars.example phone/.dev.vars
```

```bash
cd phone && npx wrangler dev --port 8787 --ip 127.0.0.1
```

Then run Rolla with `ROLLA_PHONE_URL=http://127.0.0.1:8787`. The example file turns the account check off. To
try it with accounts, take `REQUIRE_ACCOUNT` out of `phone/.dev.vars`, run the credits server first (`npx wrangler
dev` in [server/](../server/README.md)), give this one another port, and set `ROLLA_CREDITS_URL` as well: the two
find each other on the same computer. The app in the
iPhone simulator reaches it (see [mobile/README.md](../mobile/README.md#build-it)). A real phone needs an HTTPS address, so it needs the
deployed server.

## Deploy

Only from GitHub: a change to the server, its page or a shared file the server is built from, that
reaches `main` deploys it (`.github/workflows/phone.yml`). Nobody runs `wrangler deploy` by hand. It uses
the credits server's Cloudflare account and secrets, and its `server` environment.

Release builds of Rolla get the Worker's address from the repository variable `ROLLA_PHONE_URL`
(`MAIN_VITE_ROLLA_PHONE_URL` at build time, in `release.yml`). Without it, the Phone button doesn't
appear. After the first deploy, set it to the address Wrangler prints, such as
`https://rolla-phone.<account>.workers.dev`.

Type-check the Worker with `npx wrangler types && npx tsc -p tsconfig.json` in `phone/`. The viewer
is checked with Rolla itself (`npm run typecheck`).

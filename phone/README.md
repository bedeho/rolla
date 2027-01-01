# Rolla phone server and viewer

Watch the library on the computer running Rolla (macOS, Windows or Linux) from a phone, iPhone or
Android, at home or away, with nothing set up on the router. The phone uses the Rolla app
([mobile/](../mobile/README.md)), which has the viewer in `phone/src/` inside it. This folder also has
the server that introduces the two. **Prototype.**

## How it works

1. In Rolla on the computer, **Phone** in the top bar turns phone viewing on and shows a QR code and
   a short code to type, both good for ten minutes and for one phone.
2. The phone joins a signaling room named after a hash of that code, on this Worker, and gets a key of
   its own from the computer (`phone/src/pair-link.ts`, `src/main/phone-devices.ts`):
   - **Scanned:** the QR code also holds a long random token, in the part after `#`, which browsers
     never send to a server. Both sides sign with it, so the phone is paired at once.
   - **Typed:** eight letters could be guessed or listened in on, so both screens show a six-digit
     number worked out from both sides' connection, and the person confirms on the computer that they
     match. Each side commits to its half first, so nobody in between can steer the number.

   The computer lists the phones by name and can remove one without unpairing the others. The app keeps
   its key in the Keychain (iPhone) or encrypted by the Keystore (Android). A code from Rolla 0.3.6 or
   older (`#k=`) holds one key for every phone: it still works, listed as one shared link.
   Scanned with the phone's own camera, the QR code opens a small page here (`phone/public/`), which
   opens the app with the code or says where to get it. Nothing plays in the browser.
3. Only a computer signed in to a Rolla account may connect phones. It shows this server its session,
   which the server asks the credits server about (`CREDITS` in `wrangler.toml`) and keeps nowhere. A
   computer without one waits outside the room, and a phone that looks for it there is told that its
   owner has to sign up, which the phone says. The phone itself never signs in. If the credits server
   doesn't answer, the computer is let in: an account is no reason for a phone to stop working.
4. Paired, both sides meet in a room named after the computer's secret. The room only passes a WebRTC
   offer and answer between them. Each side signs its own description with that phone's key, so neither
   the server nor anyone who learns the room's name can come between them. The first request (`hello`)
   says which version each side speaks: a phone too old for the computer is told to update.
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
10. There is one watch state, kept on the computer, and Rolla's window and every phone share it:
   what was watched, where each instructional was left off (so **Continue watching** carries on
   from another device) and each chapter in it, favourite instructionals, chapter stars and viewed marks, and the player's
   speed and subtitle settings (`src/main/watch-state.ts`). A change on any of them is sent to the
   others as it happens: the computer sends `{"event":"changed"}` on each phone's rpc channel.

| Part | Where |
|---|---|
| This server: signaling rooms, outcome count, the page behind the QR code | `phone/` (Cloudflare Worker + Durable Objects) |
| The viewer's screens | `phone/src/app.ts`, `phone/src/pair.ts` |
| The phone's side of the connection | `phone/src/connection.ts` |
| The Android app's sample library, in place of a computer | `phone/src/demo.ts` ([mobile/README.md](../mobile/README.md#the-sample-library)) |
| Reporting a quiz question to the Rolla team | `phone/src/report.ts`, sent by `mobile/src/main.ts` |
| What the viewer needs from the app | `phone/src/platform.ts`, `mobile/src/main.ts` |
| The protocol both sides share | `src/renderer/src/phone-link.ts` |
| How a computer shows its session, and what it is told | `src/shared/phone-signal.ts` |
| Codes, keys, links and the number to compare | `src/shared/phone-pairing.ts` |
| The paired phones, and pairing a new one | `src/main/phone-devices.ts` |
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

## Keeping the computer reachable

A phone can only reach the computer while it is awake and Rolla is open. With **Keep this computer
awake** ticked (the default), Rolla stops it from going to sleep when idle while phone viewing is on
(Electron's power save blocker, on macOS, Windows and Linux); the display can still turn off. A
laptop with its lid closed usually still sleeps.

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

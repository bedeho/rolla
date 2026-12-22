# Rolla phone viewer

Watch the library on the computer running Rolla (macOS, Windows or Linux) from a phone, iPhone or
Android, at home or away, with nothing from an app store and nothing set up on the router.
**Prototype.**

## How it works

1. In Rolla on the computer, **Phone** in the top bar turns phone viewing on and shows a QR code.
   The code holds this server's address and a pairing secret, in the part after `#`, which browsers
   never send to a server.
2. The phone opens the page in its browser and can keep it as an app. The library shows how, for the
   browser it is open in (`phone/src/home-screen.ts`): an **Install** button where the browser offers
   to install (Chrome, Edge and Samsung Internet on Android), and otherwise the steps through that
   browser's menu, as no iPhone browser lets a page do it. The manifest has maskable icons for
   Android's icon shapes, and no `start_url`: an iPhone Home Screen app has storage of its own, so it
   must start from the address it was added from, which holds the pairing secret.
3. Both sides join a signaling room named after a hash of the secret, on this Worker. The room only
   passes a WebRTC offer and answer between them. Each side signs its own description with the
   secret, so neither the server nor anyone who learns the room's name can come between them.
4. The phone then talks to the computer directly, over an encrypted WebRTC connection: on the same
   Wi-Fi it stays on the Wi-Fi, and away from home it crosses the internet when the two networks
   allow it. Library requests go over one data channel; each video and cover gets a channel of its
   own.
5. Videos are converted on the computer from any point (`src/main/playback-stream.ts`) and played
   with Media Source Extensions, the web standard, or Apple's Managed Media Source on iPhone, which
   has only that. The phone grants the computer bytes as it plays, so the computer converts only
   about 90 seconds ahead.
6. The player's quality menu offers Auto, 360p to 1080p, and Original (the file's own video, sent
   unconverted when it is H.264). Which of these a computer offers depends on that computer: the
   first time a phone asks, Rolla tests the encoders its ffmpeg has, hardware ones included, and
   offers a quality only if something there can make it in time (`src/main/playback-quality.ts`).
   Auto starts where it last settled, steps down when the video is about to run out, and steps up,
   where the buffered video ends, once the connection has plenty to spare.
7. The player has what Rolla's own player has, short of chat, the Quizzes page and diagrams: chapters on the
   timeline and in an outline across every volume, previous and next chapter, the chapter and volume
   over the picture, subtitles from the transcript, speeds from 0.25× to 2×, the next volume playing
   on its own, a star and a viewed mark on each chapter, and the questions asked while watching
   (after each chapter or at random moments, set for each instructional in the player's settings,
   with the results and what to watch again). The computer writes and keeps the questions and
   answers, so the phone and Rolla's window share them. Turned sideways, or in full screen, it
   is the whole screen.
8. The library has three pages. **Home** has what to carry on with (the chapter it was left at, and
   how far into that video), favourites, what was watched and added lately, and the technique areas.
   **Library** has the structure of Rolla's Instructionals page: instructors, techniques, academies
   and people's own labels, each opening to a list that can be narrowed, filtered by progress and
   sorted, and a search across all of it. **Favourites** has the starred instructionals and chapters.
   Tapping an instructional opens the player where it was left off, at the next video if that one was
   finished, or at the first one not watched yet, with its volumes and chapters below
   (`src/shared/watch-next.ts`). This page is deployed apart from the app, so it also works with a
   Rolla too old to send the labels: it then lists the library without them and says to update.
9. There is one watch state, kept on the computer, and Rolla's window and every phone share it:
   what was watched, where each instructional was left off (so **Continue watching** carries on
   from another device), favourite instructionals, chapter stars and viewed marks, and the player's
   speed and subtitle settings (`src/main/watch-state.ts`). A change on any of them is sent to the
   others as it happens: the computer sends `{"event":"changed"}` on each phone's rpc channel.

| Part | Where |
|---|---|
| This server: phone page, signaling rooms, outcome count | `phone/` (Cloudflare Worker + Durable Objects) |
| The protocol both sides share | `src/renderer/src/phone-link.ts` |
| Why a connection failed, and the outcome reports | `src/shared/phone-outcome.ts` |
| The computer's side: settings, keep-awake, hidden host window, byte streams | `src/main/phone-viewer.ts` |
| What a phone may ask, checked | `src/main/phone-rpc.ts` |
| The shared watch state, and who is told of a change | `src/main/watch-state.ts` |
| The hidden host page that does the WebRTC work on the computer | `src/renderer/phone-host.html`, `src/renderer/src/phone-host.ts` |
| The dialog in Rolla | `src/renderer/src/phone-viewer.tsx` |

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

Rolla's dialog shows the same cause for that phone for two minutes.

## Counting outcomes

To learn how often a relay would be needed before paying for one, the phone reports each
connection's outcome through its signaling room: `local-network`, `direct`, `relay` or `failed`
with its cause, and the kind of computer (`mac`, `windows`, `linux`). The `ConnectionStats` Durable
Object keeps a count per day of those three fields and nothing else: no addresses, rooms, names or
library details. A room accepts at most four reports per phone connection. Rolla's dialog says this
before phone viewing is turned on.

To read the count, set a token and ask for it:

```bash
cd phone && npx wrangler secret put STATS_TOKEN
```

```bash
curl -H "Authorization: Bearer $STATS_TOKEN" "https://<worker address>/stats?days=30"
```

Cloudflare keeps what the Worker prints and its errors (`[observability]` in `wrangler.toml`):
search them in the dashboard under the Worker's Logs. With the `SENTRY_DSN` GitHub secret set (the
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
cd phone && npx wrangler dev --port 8787 --ip 127.0.0.1
```

Then run Rolla with `ROLLA_PHONE_URL=http://127.0.0.1:8787`. A browser on the same computer can open
the QR code's address (`127.0.0.1` counts as secure, which Web Crypto needs). A real phone needs an
HTTPS address, so it needs the deployed server.

## Deploy

Only from GitHub: a change to `phone/`, or to a shared file the page is built from, that reaches
`main` deploys it (`.github/workflows/phone.yml`). Nobody runs `wrangler deploy` by hand. It uses
the credits server's Cloudflare account and secrets, and its `server` environment.

Release builds of Rolla get the Worker's address from the repository variable `ROLLA_PHONE_URL`
(`MAIN_VITE_ROLLA_PHONE_URL` at build time, in `release.yml`). Without it, the Phone button doesn't
appear. After the first deploy, set it to the address Wrangler prints, such as
`https://rolla-phone.<account>.workers.dev`.

Type-check the Worker with `npx wrangler types && npx tsc -p tsconfig.json` in `phone/`. The phone
page is checked with the app (`npm run typecheck`).

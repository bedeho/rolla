# Rolla phone viewer

Watch the library on your Mac from an iPhone, at home or away, with nothing installed on the phone
and nothing set up on the router. **Prototype.**

## How it works

1. In Rolla on the Mac, **Phone** in the top bar turns phone viewing on and shows a QR code. The
   code holds this server's address and a pairing secret, in the part after `#`, which browsers
   never send to a server.
2. The phone opens the page, and can keep it with Safari's **Share → Add to Home Screen**.
3. Both sides join a signaling room named after a hash of the secret, on this Worker. The room only
   passes a WebRTC offer and answer between them. Each side signs its own description with the
   secret, so neither the server nor anyone who learns the room's name can come between them.
4. The phone then talks to the Mac directly, over an encrypted WebRTC connection: on the same Wi-Fi
   it stays on the Wi-Fi, and away from home it crosses the internet when the two networks allow
   it. Library requests go over one data channel; each video and cover gets a channel of its own.
5. Videos are converted on the Mac from any point (`src/main/playback-stream.ts`) and played with
   Media Source Extensions (Managed Media Source on iPhone). The phone grants the Mac bytes as it
   plays, so the Mac converts only about 90 seconds ahead.
6. The player's quality menu offers Auto, 360p to 1080p, and Original (the file's own video, sent
   unconverted when it is H.264). Which of these a Mac offers depends on that Mac: the first time a
   phone asks, Rolla tests the encoders its ffmpeg has, hardware ones included, and offers a quality
   only if something there can make it in time (`src/main/playback-quality.ts`). Auto starts where
   it last settled, steps down when the video is about to run out, and steps up, where the buffered
   video ends, once the connection has plenty to spare.

There is **no relay (TURN) yet**. When the two sides can't reach each other directly, the phone says
so. The Mac's dialog and the phone's player both show how each phone is connected (same network,
direct, or relay), which is what this prototype is meant to measure.

| Part | Where |
|---|---|
| This server: phone page and signaling rooms | `phone/` (Cloudflare Worker + a Durable Object per room) |
| The protocol both sides share | `src/renderer/src/phone-link.ts` |
| The Mac side: settings, keep-awake, hidden host window, byte streams | `src/main/phone-viewer.ts` |
| The hidden host page that does the WebRTC work on the Mac | `src/renderer/phone-host.html`, `src/renderer/src/phone-host.ts` |
| The dialog in Rolla | `src/renderer/src/phone-viewer.tsx` |

## Keeping the Mac reachable

A phone can only reach the Mac while it is awake and Rolla is open. With **Keep this Mac awake**
ticked (the default), Rolla stops the Mac from going to sleep when idle while phone viewing is on;
the display can still turn off. A MacBook still sleeps when its lid is closed.

## Run it locally

```bash
cd phone && npx wrangler dev --port 8787 --ip 127.0.0.1
```

Then run Rolla with `ROLLA_PHONE_URL=http://127.0.0.1:8787`. A browser on the same Mac can open the
QR code's address (`127.0.0.1` counts as secure, which Web Crypto needs). A real phone needs an
HTTPS address, so it needs the deployed server.

## Deploy

```bash
cd phone && npx wrangler deploy
```

Build Rolla with `MAIN_VITE_ROLLA_PHONE_URL` set to the Worker's address. Without it, the Phone
button doesn't appear.

Type-check the Worker with `npx wrangler types && npx tsc -p tsconfig.json` in `phone/`. The phone
page is checked with the app (`npm run typecheck`).

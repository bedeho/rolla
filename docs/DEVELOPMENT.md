# Developing Rolla

Everything you need to run Rolla from source, configure it, build and release the app and work on the code. For what Rolla is and how to install the app, see the [README](../README.md).

## Quick start (from source)

You need:

- a C/C++ toolchain to build native modules and local Whisper:
  - **macOS:** the Xcode Command Line Tools (`xcode-select --install`); on Intel Macs also CMake (`brew install cmake`)
  - **Linux:** `build-essential`, `python3` and `cmake`
  - **Windows:** Visual Studio Build Tools with **Desktop development with C++** (which includes CMake), and Python 3
- **Node 22.12 or newer 22.x**. With [nvm](https://github.com/nvm-sh/nvm), run `nvm install` in the repository folder.
- about **1.3 GB of disk space**: ~800 MB of dependencies, plus the ~490 MB Whisper model
- an **OpenAI API key** for the chat, quiz and diagram features. Importing and transcribing videos works without one.

```bash
git clone https://github.com/bedeho/rolla.git
cd rolla
nvm install          # or otherwise use Node 22
npm ci               # dependencies (~3 min)
npm run setup        # builds local Whisper, downloads its model (~490 MB, a few minutes) and yt-dlp (~60 MB)
npm run dev          # launches the app
```

`npm run setup` is safe to re-run. It shows download progress and verifies checksums. If you only want to try the app quickly from source, `npm run setup -- --skip-whisper` skips Whisper: videos with embedded subtitles still get transcripts.

If anything goes wrong, run `npm run doctor`. It checks each part of your setup and tells you how to fix what it finds.

No videos to hand? Write a small demo instructional to a folder with `npm run demo` (it goes to `local-data/demo-library/`) and import it yourself.

## Configuration

The common settings are below. Every environment variable, with what is required and which values
are valid, is in [CONFIGURATION.md](CONFIGURATION.md).

| Setting | How |
| --- | --- |
| OpenAI models | Edit [`src/shared/models.ts`](../src/shared/models.ts). It is the only place model ids appear. **AI access → Test key** (the AI access button at the right of the top bar) reports any model your account can't use. |
| Rolla credit (free credit for new users) | Set `MAIN_VITE_ROLLA_CREDITS_URL` to the address of a deployed [credits server](../server/README.md) when running `npm run build` or `npm run dist`; it is built into the app. To try one from source, set `ROLLA_CREDITS_URL` instead: an app run from source never uses the built-in address, so that it isn't counted as an install. Without either, the app needs an API key, and everything else works as usual. With a server, credit pays for OpenAI and Claude through it, each only while no key of that provider is saved. |
| Phone viewer | Set `MAIN_VITE_ROLLA_PHONE_URL` to the address of the deployed [phone viewer](../phone/README.md) when running `npm run build` or `npm run dist`; release builds take it from the repository variable `ROLLA_PHONE_URL`. To try one from source, set `ROLLA_PHONE_URL` instead. Without either, there is no Phone button. The phone viewer deploys from GitHub when a change to it reaches `main`. |
| Phone app | Built from [mobile/](../mobile/README.md), apart from the desktop app. |
| Name, app id and links | Edit [`app.config.json`](../app.config.json); see [Make your own version](YOUR_OWN_VERSION.md). |
| Crash reports | Create a free project at [sentry.io](https://sentry.io) (platform: Electron) and set `MAIN_VITE_SENTRY_DSN` to its DSN when running `npm run build` or `npm run dist`, in the environment or in `.env`; it is built into the app. For readable stack traces, also set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` in the environment (not `.env`): the build then uploads its source maps to Sentry and leaves them out of the app. Without a DSN, the app sends no reports. Builds run from source send none either, unless you also set `ROLLA_CRASH_REPORTS_IN_DEV=1`. What a report holds, and what is removed first, is in [`src/main/crash-reports.ts`](../src/main/crash-reports.ts) and [`src/main/crash-scrub.ts`](../src/main/crash-scrub.ts). |
| Use your own whisper.cpp | Set `WHISPER_CPP_BIN` (the `main` or `whisper-cli` binary) and optionally `WHISPER_CPP_MODEL` (a ggml model file) before `npm run dev`. |
| Move the Whisper install | Set `WHISPER_CPP_ROOT` to a folder containing `source/` and `models/`. |
| Use a separate data folder | Set `ROLLA_USER_DATA_DIR`, for example to try something without touching your own library. |
| Drive the app from a script | Also set `ROLLA_HIDE_WINDOW=1` and pass `--remote-debugging-port=0`. The window stays off the screen, and its page still runs, takes clicks and can be photographed over the DevTools protocol. |

## Where Rolla keeps data

| What | Where |
| --- | --- |
| Library database, transcripts, thumbnails, logs, and encrypted API key | `~/Library/Application Support/Rolla/` on macOS, `%APPDATA%\Rolla\` on Windows (the Microsoft Store's Rolla has [a folder of its own](MICROSOFT_STORE.md)), `~/.config/Rolla/` on Linux |
| Pictures shown over the player's timeline | `assets/<video>/previews-v1-*.jpg` in the data folder above: one for every 5 seconds, 25 to a file. Made as a video is added, or in the background while an older one is watched. Safe to delete: they are made again |
| Whisper runtime and model (packaged app) | `whisper/` in the app's resources |
| Whisper runtime and model (from source) | `resources/whisper/` in the repository (git-ignored) |
| YouTube downloader | `yt-dlp/` in the app's resources; from source, `resources/yt-dlp/` in the repository (git-ignored) |
| Videos downloaded from YouTube | `youtube/` in the data folder above. Deleting an instructional leaves them, and adding it again uses them |
| Store catalogue | `resources/catalog/store-catalog.sqlite` (committed to the repository; shipped inside the app) |
| Demo library from `npm run demo` | `local-data/demo-library/` (git-ignored) |

Your original videos are referenced where they are and are never copied.

**Uninstall:** delete the app (on Windows, uninstall it from **Settings → Apps**; or delete the repository folder) and the data folder above.

## Labels

The label library lives in [`src/shared/labels/`](../src/shared/labels/): about 150 instructors, 30 academies and platforms, and 200 techniques, each with a description. To improve automatic labelling, add names or aliases to those files. Instructionals are labelled again by themselves when the lists change.

## Importing without the UI

Each subfolder of the root becomes one instructional named after the folder. Files are checked by decoding them: only real video is imported, and the best image in the folder (preferring names like `cover` or `poster`) becomes the cover.

```bash
npm run build
npx electron . --import-instructionals-root="/absolute/path/to/Instructionals"
```

On macOS, if your videos are in iCloud Drive, give your terminal access to it. Files that can't be read are skipped rather than imported broken.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `npm ci` fails building `better-sqlite3` | Install the C/C++ toolchain listed under [Quick start](#quick-start-from-source), check that you are on Node 22, then run `npm ci` again. |
| The app won't start after an interrupted install or test run | `npm run rebuild`, then `npm run doctor`. |
| A video fails with *Local transcription is not set up* | Run `npm run setup`, then click the video's retry button. |
| `npm run setup` reports a checksum mismatch | Run it again. If it keeps failing, the upstream file changed, so please open an issue. |
| *YouTube downloads have stopped* | YouTube changed something. A Rolla release with a newer yt-dlp fixes it; from source, run `npm run ytdlp:update`, then `npm run setup`. |
| Chat says to set up AI access, or the key test fails | Open **AI access** from the top bar and use **Test key**; the message says whether the key was rejected, rate-limited, out of credit or lacks access to a model. |
| Anything else | Run `npm run doctor` and include its output in an issue. |

## Platform support

| Platform | Status |
| --- | --- |
| macOS 12+, Apple Silicon | Supported; built and tested in CI |
| macOS 12+, Intel | Supported; built and tested in CI. Transcription runs on the CPU. |
| Windows 10/11, x64 | Supported; built and tested in CI |
| Linux, x64 | Supported; built and tested in CI on Ubuntu 22.04. Saving the API key needs a desktop keyring (GNOME Keyring or KWallet). |

Local transcription needs a CPU with AVX2 (Intel since 2013, AMD since 2015) on Windows, Linux and Intel Macs. Reports from other setups are welcome; see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Development

```bash
npm run dev          # app with hot reload (UI edits update in place; main-process edits restart the app)
npm test             # unit tests (on Electron's Node, so the native SQLite build never has to be switched)
npm run test:watch
npm run lint
npm run typecheck
npm run check        # lint + tests + typecheck + production build + launch and setup smoke tests
```

To change how Rolla answers questions, judge the change with `npm run bench`. [bench/README.md](../bench/README.md) says how to run it.

`npm run smoke` launches the production build with a throwaway data folder and fails on any renderer error. `SMOKE_LIBRARY=local-data/demo-library npm run smoke` additionally imports the demo library, waits until every video has a transcript, then plays one and jumps around in it. `npm run smoke:setup` uses the production build as someone new does, with the mouse and the keyboard: agrees to the disclaimer, adds an instructional, gets free credit, signs in with an emailed code, asks a question and makes a flow chart. It also adds long videos with **Generate chapters for long videos** ticked, and checks when their chapters come. The credits server is the real code, and OpenAI and the email are faked, so it costs nothing. CI runs all three.

## Building the app

```bash
npm run setup        # if you haven't already: the app bundles this Whisper build
npm run dist         # → dist/, for the platform you run it on (see below)
npm run demo         # a demo library to test with
npm run smoke:app -- dist/Rolla-<version>-mac-arm64.dmg --library local-data/demo-library
```

`npm run dist` packages Rolla for the computer it runs on: a `.dmg` and an update zip on macOS, an installer on Windows, an AppImage and a `.deb` on Linux. The app it makes never updates itself, so your changes stay. Set `ROLLA_UPDATE_REPOSITORY=owner/name` to have it follow a repository's releases, as the release workflow does. Every package carries the Whisper model that `npm run setup` downloaded, so neither the app nor its installers download anything. The `.dmg` opens to a window with Rolla, an arrow to the Applications folder and Rolla's icon on the volume; `npm run brand` draws its background. The model's address, checksum and size are defined once, in [whisper-model.conf](../resources/installer/whisper-model.conf). The first time, `npm run dist` builds the app's own ffmpeg (about 5 minutes, longer on Windows; see [Licenses](#licenses) for why). On Linux that needs `nasm` and `zlib1g-dev`, and on an Intel Mac `nasm` (`brew install nasm`). On Windows it needs [MSYS2](https://www.msys2.org) with `pacman -S --needed make diffutils tar xz mingw-w64-x86_64-gcc mingw-w64-x86_64-nasm`. `npm run smoke:app` runs the packaged app the way a user would (pass the `.dmg`, which it opens and runs Rolla from without installing, checking the window people see, or `dist/win-unpacked` or `dist/linux-unpacked`), imports the demo library, and checks transcription and video playback. The release workflow runs each installer for real on its CI machine, then runs `smoke:app` on the installed app. It then checks that the installed app updates itself: `node scripts/update-test.mjs <installed app> --feed <folder>` serves a build packaged as version 99.0.0 (`ROLLA_VERSION=99.0.0 ROLLA_DIST_DIR=dist-update npm run dist`, both with `ROLLA_UPDATE_REPOSITORY` set) from a local web server, points the app's updater at it with `ROLLA_UPDATE_URL` instead of GitHub, waits for the download, quits, and checks the installed version. Windows and the AppImage must download only what changed. Windows works that out from the installed version's `.exe.blockmap`, so `--previous <folder>` says where that is. An unsigned Mac build must announce the new version instead. It also installs the newest published release older than the build ([scripts/previous-release.mjs](../scripts/previous-release.mjs)) and checks that it updates itself to the new build, the update people with Rolla installed will actually get. Installing from the command line skips the check macOS and Windows make before they open a download, so `node scripts/check-signatures.mjs <file>...` makes it: Gatekeeper must accept the `.dmg`, the app in it and the app in the update zip as notarized, with the ticket stapled, and Windows must find a valid signature on the installer and the app. A release stops there unless the repository variable `ROLLA_ALLOW_UNSIGNED` (for Windows) or `ROLLA_ALLOW_UNSIGNED_MAC` is `true` ([CONFIGURATION.md](CONFIGURATION.md)).

`npm run catalog` reads BJJ Fanatics' public product list once (about 13 requests, spaced out, identified as an automated agent as its `agents.md` asks) and compiles it into a SQLite file with a ready-made search index. The app opens that file read-only: clients never contact the store. At the first search, the app also reads each description's chapter list ([store-chapters.ts](../src/main/store-chapters.ts)) into an index in memory, so the chat can suggest an instructional for the chapters it spends on a topic. That takes a fraction of a second and is not in the file, so changing how the lists are read needs no new catalogue.

The compiled file, `resources/catalog/store-catalog.sqlite` (about 32 MB), is committed to the repository, so a checkout already has it and neither `npm run dist` nor the release workflow contacts the store. To refresh it, run `npm run catalog` on your own computer and commit the new file; do that before a release when the chat should know about the newest instructionals. Each refresh adds the whole file to the repository's history, so don't refresh it more often than releases need. From source, the app uses the copy in `resources/catalog/` (or `ROLLA_STORE_CATALOG`).

Installed apps get a newer catalogue only with a new release: the app does not download one in between.

### The YouTube downloader

Rolla downloads YouTube videos with [yt-dlp](https://github.com/yt-dlp/yt-dlp), which it runs as a separate program. [scripts/yt-dlp.json](../scripts/yt-dlp.json) pins its version and the checksums of its files, `npm run setup` unpacks it into `resources/yt-dlp/`, and `npm run dist` puts it in the app. How downloads survive a lost connection or a crash is in [design/youtube-instructionals.md](design/youtube-instructionals.md).

YouTube changes often break older versions of yt-dlp, and installed copies of Rolla get a newer one only by updating Rolla. [yt-dlp.yml](../.github/workflows/yt-dlp.yml) looks for a new version every six hours. When there is one, it checks yt-dlp's signature, puts the version on top of the newest Rolla version tag with the next patch number, so nothing unreleased goes out with it, tags that, merges it into `main` and runs the release workflow. An issue then says that the draft is ready to publish, or what went wrong. Set the repository variable `ROLLA_YTDLP_AUTO_PUBLISH` to `true` to have it published without anyone. The workflow runs from the default branch only.

To move to a new version by hand, run `npm run ytdlp:update` (needs `gpg`) and `npm run setup`, then `npm test -- tests/ytdlp.test.ts`, which runs the real program against a local server.

### What installing looks like

[install-walkthrough.yml](../.github/workflows/install-walkthrough.yml) installs the published Rolla the way a visitor does, every day and after each release, on Windows 11, Windows Server, macOS 15 and macOS 26: it opens the website, presses Download, and presses through every window until Rolla shows its first page. On Windows 11 it does so twice: through the Microsoft Store, where the website's main button leads, and with the installer from the list of downloads. [release.yml](../.github/workflows/release.yml) does the same with the installers it just built, and drafts no release if something is wrong.

It fails when people would meet a screen nobody expected, miss one, get an old version or not get through, or when installing goes over its limits: the presses it takes, the warnings among them, and how long a window may hang. A computer where something is off tries again on a fresh one first. Every day it also checks that the website offers the latest release when GitHub doesn't answer the page's script.

- **The pictures:** the run's summary and the issue link to a page with every screen.
- **The issue:** while the published Rolla has a problem, an issue labelled `install-test` is open. It closes itself.
- **What is normal:** [expected.json](../scripts/install-walkthrough/expected.json) lists the screens and the limits. Change it when a change is meant, or is Microsoft's or Apple's to make. A step marked `fault` is a problem we know of; `fixedIn` names the version that fixes it, and from that version on the test fails if it comes back.

It can't show Smart App Control, which some Windows 11 computers use to block unsigned apps: it is off on GitHub's.

### Releasing

Releases are built by CI ([.github/workflows/release.yml](../.github/workflows/release.yml)):

```bash
npm version 0.2.0 --no-git-tag-version   # then commit and push
git tag v0.2.0 && git push origin v0.2.0
```

The workflow builds and tests all four platforms, with the store catalogue that is in the repository at that tag, and drafts a GitHub release. It attaches the installers, the auto-updater's `latest*.yml` files, the ffmpeg sources and `SHA256SUMS.txt`. Before drafting, it checks that every platform's `latest*.yml` names the new version and lists files that are there, with matching sizes and checksums ([scripts/check-release.mjs](../scripts/check-release.mjs)). Check the draft, then publish it. Publishing starts [release-check.yml](../.github/workflows/release-check.yml), which checks the published release the way installed copies find it: GitHub must call it the latest release, and every file must download and match. If it fails, installed copies aren't being offered the release or can't install it. Installed copies of Rolla only see published releases, and they update themselves from them ([src/main/updater.ts](../src/main/updater.ts)). The repository must be public for that, because the updater downloads from GitHub without signing in.

Releases are signed with repository secrets, which the workflow's header lists. A Mac release that isn't signed and notarized stops before it is drafted, unless `ROLLA_ALLOW_UNSIGNED_MAC` is `true`; an unsigned Windows build does too, unless `ROLLA_ALLOW_UNSIGNED` is `true`. Pull request builds are never signed, so signing is only exercised by a release or a local signed build.

- **macOS:** a Developer ID Application certificate (signs the app and the `.dmg`) and an App Store Connect API key (notarizes both), from the Apple Developer Program ($99 a year). Signed Mac builds open without a warning and install their own updates.
- **Windows:** an [Azure Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) account ([$9.99 a month](https://azure.microsoft.com/en-us/pricing/details/artifact-signing/)).

What signing changes on Windows:

- **SmartScreen can recognise the publisher.** It stops warning once it knows the file or who signed it. An unsigned release starts again from nothing every time. Microsoft says a new publisher [can need weeks and hundreds of installs](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation), gives no exact number, and doesn't promise that trust carries over to the next release. Until then the warning names the publisher.
- **Smart App Control**, which is on in some copies of Windows 11, blocks an unsigned Rolla with [no way past it](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions). It judges each program and library, so a signed build signs all of them and stops if one is left out.
- **There is no way back.** Once a signed Rolla is published, every later release has to be signed under the same name, because installed copies refuse any other.

The run for a version's tag also keeps a package for the Microsoft Store. Publishing the release sends it there, and the Store gives it to people once Microsoft has reviewed it: [MICROSOFT_STORE.md](MICROSOFT_STORE.md#new-versions).

To sign a local build, set the same variables that [scripts/dist.mjs](../scripts/dist.mjs) lists before running `npm run dist`.

## Licenses

yt-dlp is public domain (the Unlicense), but its ready-made programs contain GPL parts, so each release publishes yt-dlp's source next to the downloads too.

Rolla is released under the [MIT License](../LICENSE). It uses whisper.cpp (MIT) and the OpenAI Whisper model weights (MIT). The Manrope and DM Mono fonts are bundled under the SIL Open Font License.

FFmpeg is GPL software. When you run from source, Rolla uses the development binary from [`ffmpeg-static`](https://github.com/eugeneware/ffmpeg-static). That build reports itself as not legally redistributable, so the packaged app never includes it. Instead, `npm run dist` builds FFmpeg with x264 (on Windows also zlib, and on Windows and Linux the NVIDIA and AMD encoder headers) from pinned, unmodified sources ([scripts/build-ffmpeg.mjs](../scripts/build-ffmpeg.mjs)), and each release publishes those sources next to the downloads. [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) lists everything the app contains.

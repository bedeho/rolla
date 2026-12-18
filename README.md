# Rolla

Rolla is a local-first desktop app for studying BJJ instructionals. Point it at the videos you own. It builds timestamped transcripts on your machine, then lets you ask questions, generate quizzes and map positions as diagrams. Every answer cites the exact moments in the videos, and you can open them as stills or playable clips.

![The Rolla library with the sample instructional imported](docs/library.png)

> **Status:** an early, developer-oriented project. It runs on **macOS** (Apple Silicon and Intel), **Windows** and **Linux**, each built and tested in CI (see [Platform support](#platform-support)).

## Install

Download Rolla for your computer from the [Releases page](https://github.com/bedeho/rolla/releases):

| Computer | Download |
| --- | --- |
| Mac with Apple Silicon (M1 or later), macOS 12+ | `Rolla-<version>-mac-arm64.dmg` |
| Mac with an Intel processor, macOS 12+ | `Rolla-<version>-mac-x64.dmg` |
| Windows 10 or 11 (x64) | `Rolla-<version>-windows-x64-setup.exe` |
| Linux (x64) | `Rolla-<version>-linux-x86_64.AppImage`, or the `.deb` for Debian and Ubuntu |

Everything Rolla needs is inside, except the speech model for local transcription (466 MB), which it downloads once on first launch. A **Speech model** counter in the top bar shows the progress. Videos with embedded subtitles don't need it; others are transcribed as soon as it finishes.

Rolla keeps itself up to date: it checks for a new version in the background, downloads it and installs it the next time you quit. **Restart to update** in the top bar installs it at once.

The downloads are not yet signed, so your system warns about them the first time:

- **macOS:** open Rolla and click **Done** when macOS says it can't verify the app. Open **System Settings → Privacy & Security**, scroll down to the message about Rolla and click **Open Anyway**, then confirm. Unsigned Mac builds can't install updates themselves, so when one is out, **Rolla x.y.z is out** in the top bar opens its download page.
- **Windows:** SmartScreen says it protected your PC. Click **More info**, then **Run anyway**.
- **Linux:** make the AppImage executable (`chmod +x Rolla-*.AppImage`) and run it, or install the `.deb` with `sudo apt install ./Rolla-*.deb`.

After that it opens normally. Then follow [your first analysis in five minutes](#your-first-analysis-in-five-minutes).

## Quick start (from source)

You need:

- a C/C++ toolchain to build native modules and local Whisper:
  - **macOS:** the Xcode Command Line Tools (`xcode-select --install`); on Intel Macs also CMake (`brew install cmake`)
  - **Linux:** `build-essential`, `python3` and `cmake`
  - **Windows:** Visual Studio Build Tools with **Desktop development with C++** (which includes CMake), and Python 3
- **Node 22.12 or newer 22.x**. With [nvm](https://github.com/nvm-sh/nvm), run `nvm install` in this folder.
- about **1.3 GB of disk space**: ~800 MB of dependencies, plus the ~490 MB Whisper model
- an **OpenAI API key** for the chat, quiz and diagram features. Importing and transcribing videos works without one.

```bash
git clone https://github.com/bedeho/rolla.git
cd rolla
nvm install          # or otherwise use Node 22
npm ci               # dependencies (~3 min)
npm run setup        # builds local Whisper and downloads its model (~490 MB, a few minutes)
npm run dev          # launches the app
```

`npm run setup` is safe to re-run. It shows download progress and verifies checksums. If you only want to try the app quickly from source, `npm run setup -- --skip-whisper` skips Whisper: videos with embedded subtitles still get transcripts.

If anything goes wrong, run `npm run doctor`. It checks each part of your setup and tells you how to fix what it finds.

### Your first analysis in five minutes

The first time Rolla opens, its **Get started** page walks you through these steps.

1. **Add the sample instructional.** Click **Try with a sample**. Rolla creates a small synthetic instructional with two short videos: one with embedded subtitles, and one with spoken narration that is transcribed by local Whisper. The pictures are test patterns, so ask about the spoken content, not the visuals. Both videos should reach *Ready* within a minute or two.
2. **Add your OpenAI key.** Click **Add API key** (or **API key**, top right), paste your key and click **Save key**. Rolla checks the key and confirms that your account can use the models the app needs.
3. **Ask a question.** For example, *"How do I set up the kimura from closed guard?"* The answer cites timestamps in the sample videos; click one to watch that moment.

When running from source you can also write the same sample to a folder with `npm run demo` (it goes to `local-data/demo-library/`) and import it yourself.

Then import your own instructionals: choose a folder of videos, or a folder of such folders, one per instructional.

## Labels

Rolla labels every instructional with its instructor, the academy or platform it comes from, and the techniques it covers. It ships with a library of about 150 instructors, 30 academies and platforms (AOJ, Atos, Submeta, BJJ Fanatics…) and 200 techniques, each with a description, in [`src/shared/labels/`](src/shared/labels/). It applies them automatically from the instructional's title, folder, video and chapter titles, and the techniques talked about most in its transcripts; instructionals imported from BJJ Fanatics are labelled as such. Filter the library by label with **Labels** next to the search box, or browse every label on the **Labels** page. You can also add your own labels, which Rolla applies wherever their name appears in a title, and add or remove labels on any instructional from its **⋯ → Edit labels** menu. A label you remove stays removed. To improve automatic labelling, add names or aliases to those files: instructionals are labelled again by themselves when the lists change.

## What leaves your computer

| Stays on your machine | Sent to OpenAI (only when you use chat, quizzes or diagrams) |
| --- | --- |
| Your video and audio files (never copied, uploaded or modified) | Your question and the conversation so far |
| Transcripts and the library database | Transcript excerpts relevant to the question |
| Your API key (encrypted with the OS keychain) | Up to 3 JPEG stills per request and 12 per answer, when the model asks to see the video |

Transcription runs locally: Rolla first uses subtitle tracks embedded in the video, and otherwise runs [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with the multilingual *small* model.

**Free credit:** a build of Rolla that knows a Rolla credits server (see below) gives each new Mac some free credit, so chat, quizzes and diagrams work without a key. Requests then go through that server to OpenAI, which sees the same content as above. The server keeps a hash that identifies the Mac and what each request cost, never the questions or answers. A meter in the top bar shows the credit left, and Rolla warns when it runs low. After that, add your own key.

**Feedback:** the Feedback button in the top bar sends what you write, the email you give (if any), and the app's version and platform to the same Rolla server, which emails it to the Rolla team. Nothing else is attached.

**Costs:** with your own key, OpenAI bills your account for every chat answer, quiz and diagram, at [OpenAI's API prices](https://openai.com/api/pricing/) for the models listed in [`src/shared/models.ts`](src/shared/models.ts). Longer conversations and higher reasoning effort cost more. Importing and transcribing videos costs nothing.

## Configuration

| Setting | How |
| --- | --- |
| OpenAI models | Edit [`src/shared/models.ts`](src/shared/models.ts). It is the only place model ids appear. **API key → Test key** reports any model your account can't use. |
| Rolla credit (free credit for new users) | Set `MAIN_VITE_ROLLA_CREDITS_URL` to the address of a deployed [credits server](server/README.md) when running `npm run build` or `npm run dist`; it is built into the app. To try one from source, set `ROLLA_CREDITS_URL` instead. Without either, the app needs an API key, as before. |
| Use your own whisper.cpp | Set `WHISPER_CPP_BIN` (the `main` or `whisper-cli` binary) and optionally `WHISPER_CPP_MODEL` (a ggml model file) before `npm run dev`. |
| Move the Whisper install | Set `WHISPER_CPP_ROOT` to a folder containing `source/` and `models/`. |

## Where Rolla keeps data

| What | Where |
| --- | --- |
| Library database, transcripts, thumbnails, logs, encrypted API key, and the sample instructional if you added it | `~/Library/Application Support/Rolla/` |
| Whisper runtime and model | `resources/whisper/` in this folder (git-ignored) |
| Sample library from `npm run demo` | `local-data/demo-library/` (git-ignored) |

Your original videos are referenced where they are and are never copied.

**Uninstall:** delete this folder and `~/Library/Application Support/Rolla/`.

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
| Chat says to add an API key, or the key test fails | Open **API key** and use **Test key**; the message says whether the key was rejected, rate-limited, out of credit or lacks access to a model. |
| Anything else | Run `npm run doctor` and include its output in an issue. |

## Platform support

| Platform | Status |
| --- | --- |
| macOS 12+, Apple Silicon | Supported; built and tested in CI |
| macOS 12+, Intel | Supported; built and tested in CI. Transcription runs on the CPU. |
| Windows 10/11, x64 | Supported; built and tested in CI |
| Linux, x64 | Supported; built and tested in CI on Ubuntu 22.04. Saving the API key needs a desktop keyring (GNOME Keyring or KWallet). |

Local transcription needs a CPU with AVX2 (Intel since 2013, AMD since 2015) on Windows, Linux and Intel Macs. Reports from other setups are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

```bash
npm run dev          # app with hot reload
npm test             # unit tests (on Electron's Node, so the native SQLite build never has to be switched)
npm run test:watch
npm run lint
npm run typecheck
npm run check        # lint + tests + typecheck + production build + launch smoke test
```

`npm run smoke` launches the production build with a throwaway data folder and fails on any renderer error. `SMOKE_LIBRARY=local-data/demo-library npm run smoke` additionally imports the sample library and waits until every video has a transcript. CI runs both.

## Building the app

```bash
npm run setup        # if you haven't already: the app bundles this Whisper build
npm run dist         # → dist/, for the platform you run it on (see below)
npm run demo         # a sample library to test with
npm run smoke:app -- dist/Rolla-<version>-mac-arm64.dmg --library local-data/demo-library
```

`npm run dist` packages Rolla for the computer it runs on: a DMG and an update zip on macOS, an installer on Windows, an AppImage and a `.deb` on Linux. The first time, it builds the app's own ffmpeg (about 5 minutes, longer on Windows; see [Licenses](#licenses) for why). On Linux that needs `nasm` and `zlib1g-dev`. On Windows it needs [MSYS2](https://www.msys2.org) with `pacman -S --needed make diffutils tar xz mingw-w64-x86_64-gcc mingw-w64-x86_64-nasm`. `npm run smoke:app` runs the packaged app the way a user would (pass the DMG, or `dist/win-unpacked` or `dist/linux-unpacked`), imports the sample library, and checks transcription and video playback.

### Releasing

Releases are built by CI ([.github/workflows/release.yml](.github/workflows/release.yml)):

```bash
npm version 0.2.0 --no-git-tag-version   # then commit and push
git tag v0.2.0 && git push origin v0.2.0
```

The workflow builds and tests all four platforms and drafts a GitHub release. It attaches the installers, the auto-updater's `latest*.yml` files, the ffmpeg sources and `SHA256SUMS.txt`. Check the draft, then publish it. Installed copies of Rolla only see published releases, and they update themselves from them. The repository must be public for that, because the updater downloads from GitHub without signing in.

Signing is optional. The workflow's header lists the repository secrets that switch it on:

- **macOS:** a Developer ID Application certificate and an App Store Connect API key, from the Apple Developer Program ($99 a year). Signed Mac builds open without a warning and install their own updates.
- **Windows:** an Azure Artifact Signing account (about $10 a month). Signed installers open without a SmartScreen warning.

To sign a local build, set the same variables that [scripts/dist.mjs](scripts/dist.mjs) lists before running `npm run dist`.

## Licenses

Rolla is released under the [MIT License](LICENSE). It uses whisper.cpp (MIT) and the OpenAI Whisper model weights (MIT). The Manrope and DM Mono fonts are bundled under the SIL Open Font License.

FFmpeg is GPL software. When you run from source, Rolla uses the development binary from [`ffmpeg-static`](https://github.com/eugeneware/ffmpeg-static). That build reports itself as not legally redistributable, so the packaged app never includes it. Instead, `npm run dist` builds FFmpeg with x264 (and, on Windows, zlib) from pinned, unmodified sources ([scripts/build-ffmpeg.mjs](scripts/build-ffmpeg.mjs)), and each release publishes those sources next to the downloads. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists everything the app contains.

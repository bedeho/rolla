# Rolla

Rolla is a local-first desktop app for studying BJJ instructionals. Point it at the videos you own. It builds timestamped transcripts on your machine, then lets you ask questions, generate quizzes and map positions as diagrams. Every answer cites the exact moments in the videos, and you can open them as stills or playable clips.

![The Rolla library with the sample instructional imported](docs/library.png)

> **Status:** an early, developer-oriented project. It is tested on **macOS with Apple Silicon**; other platforms may work but are not supported yet (see [Platform support](#platform-support)).

## Quick start

You need:

- **macOS on Apple Silicon** with the Xcode Command Line Tools (`xcode-select --install`)
- **Node 22.12 or newer 22.x**. With [nvm](https://github.com/nvm-sh/nvm), run `nvm install` in this folder.
- about **1.3 GB of disk space**: ~800 MB of dependencies, plus the ~490 MB Whisper model
- an **OpenAI API key** for the chat, quiz and diagram features. Importing and transcribing videos works without one.

```bash
git clone https://github.com/bedeho/bjj_instructional_analyser.git rolla
cd rolla
nvm install          # or otherwise use Node 22
npm ci               # dependencies (~3 min)
npm run setup        # builds local Whisper and downloads its model (~490 MB, a few minutes)
npm run dev          # launches the app
```

`npm run setup` is safe to re-run. It shows download progress and verifies checksums. If you only want to try the app quickly, `npm run setup -- --skip-whisper` skips Whisper: videos with embedded subtitles still get transcripts.

If anything goes wrong, run `npm run doctor`. It checks each part of your setup and tells you how to fix what it finds.

### Your first analysis in five minutes

1. **Create a sample library.** `npm run demo` writes a small synthetic instructional to `local-data/demo-library/`. It has two short videos: one with embedded subtitles, and one with spoken narration that is transcribed by local Whisper. The pictures are test patterns, so ask about the spoken content, not the visuals.
2. **Import it.** In the app, open **Instructionals → Add instructional** and choose the `Demo - Closed Guard Fundamentals` folder. Both videos should reach *Ready* within a minute or two.
3. **Add your OpenAI key.** Click **API key** (top right), paste your key and click **Save key**. Rolla checks the key and confirms that your account can use the models the app needs.
4. **Ask a question.** Go to **Analyses** and ask, for example, *"How do I set up the kimura from closed guard?"* The answer cites timestamps in the demo videos; click one to watch that moment.

Then import your own instructionals: choose a folder of videos, or a folder of such folders, one per instructional.

## What leaves your computer

| Stays on your machine | Sent to OpenAI (only when you use chat, quizzes or diagrams) |
| --- | --- |
| Your video and audio files (never copied, uploaded or modified) | Your question and the conversation so far |
| Transcripts and the library database | Transcript excerpts relevant to the question |
| Your API key (encrypted with the OS keychain) | Up to 3 JPEG stills per request and 12 per answer, when the model asks to see the video |

Transcription runs locally: Rolla first uses subtitle tracks embedded in the video, and otherwise runs [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with the multilingual *small* model.

**Costs:** OpenAI bills your account for every chat answer, quiz and diagram, at [OpenAI's API prices](https://openai.com/api/pricing/) for the models listed in [`src/shared/models.ts`](src/shared/models.ts). Longer conversations and higher reasoning effort cost more. Importing and transcribing videos costs nothing.

## Configuration

| Setting | How |
| --- | --- |
| OpenAI models | Edit [`src/shared/models.ts`](src/shared/models.ts). It is the only place model ids appear. **API key → Test key** reports any model your account can't use. |
| Use your own whisper.cpp | Set `WHISPER_CPP_BIN` (the `main` or `whisper-cli` binary) and optionally `WHISPER_CPP_MODEL` (a ggml model file) before `npm run dev`. |
| Move the Whisper install | Set `WHISPER_CPP_ROOT` to a folder containing `source/` and `models/`. |

## Where Rolla keeps data

| What | Where |
| --- | --- |
| Library database, transcripts, thumbnails, logs, encrypted API key | `~/Library/Application Support/Rolla/` |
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
| `npm ci` fails building `better-sqlite3` | Install the Xcode Command Line Tools (`xcode-select --install`), check that you are on Node 22, then run `npm ci` again. |
| The app won't start after an interrupted install or test run | `npm run rebuild`, then `npm run doctor`. |
| A video fails with *Local transcription is not set up* | Run `npm run setup`, then click the video's retry button. |
| `npm run setup` reports a checksum mismatch | Run it again. If it keeps failing, the upstream file changed, so please open an issue. |
| Chat says to add an API key, or the key test fails | Open **API key** and use **Test key**; the message says whether the key was rejected, rate-limited or lacks access to a model. |
| Anything else | Run `npm run doctor` and include its output in an issue. |

## Platform support

| Platform | Status |
| --- | --- |
| macOS, Apple Silicon | Supported and tested in CI |
| macOS, Intel | Untested; expected to work |
| Linux | Untested. Needs `build-essential` and `python3` to compile native modules, and a desktop keyring (GNOME Keyring or KWallet) to save the API key. |
| Windows | Untested. Building local Whisper needs `make`, so point `WHISPER_CPP_BIN` at a prebuilt whisper.cpp instead. |

Reports from other platforms are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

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

## Licenses

Rolla is released under the [MIT License](LICENSE). It uses whisper.cpp (MIT) and the OpenAI Whisper model weights (MIT), downloaded by `npm run setup`. It also uses an FFmpeg binary from [`ffmpeg-static`](https://github.com/eugeneware/ffmpeg-static), which is licensed under the GPL. That is fine for running Rolla from source; if you distribute packaged builds, you take on FFmpeg's GPL obligations. The Manrope and DM Mono fonts are bundled under the SIL Open Font License.

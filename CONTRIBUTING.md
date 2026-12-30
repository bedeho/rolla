# Contributing to Rolla

Thanks for helping. Rolla is a small, developer-oriented project; issues and pull requests are welcome. To make a version of your own instead, see [Make your own version](docs/YOUR_OWN_VERSION.md).

## Getting set up

Follow the [quick start in the developer guide](docs/DEVELOPMENT.md#quick-start-from-source). If anything fails, run `npm run doctor` and include its output in your issue.

Rolla supports macOS (Apple Silicon and Intel), Windows x64 and Linux x64, and CI builds and tests each of them. When you report a bug, please say which platform you saw it on.

## Before you open a pull request

```bash
npm run check   # lint, tests, typecheck + production build, and launch and setup smoke tests
```

- Keep pull requests focused on one change, and describe how you tested it.
- Add or update tests in `tests/` for behaviour you change.
- Never commit generated or large files: built output (`out/`), the Whisper runtime and model (`resources/whisper/`), the YouTube downloader (`resources/yt-dlp/`), rendered icons, sample videos, logs or databases. `.gitignore` covers these.
- Don't commit API keys. Rolla stores the key encrypted in your app-data folder, not in the repo.
- Don't add real instructional footage or transcripts to the repo or to issues; use `npm run demo` to make test videos.
- For UI changes and UI copy, follow the [brand guide](docs/BRAND.md) and its checklist.

## Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the app with hot reload |
| `npm test` / `npm run test:watch` | Unit tests (run on Electron's Node, see `scripts/test.mjs`) |
| `npm run typecheck`, `npm run lint` | Static checks |
| `npm run build` then `npm run smoke` | Build, then launch it with a throwaway data folder |
| `npm run build` then `npm run smoke:setup` | Build, then click through setup to a flow chart, with OpenAI faked |
| `npm run demo` then `SMOKE_LIBRARY=local-data/demo-library npm run smoke` | End-to-end: import the demo library and wait for transcripts |
| `npm run doctor` | Diagnose your environment |

## Project layout

- `src/main/`: Electron main process: library, processing jobs, OpenAI calls, IPC.
- `src/preload/`: the `window.rolla` bridge exposed to the UI.
- `src/renderer/`: the React UI.
- `src/shared/`: types and logic shared by both sides; `models.ts` lists every OpenAI model the app uses.
- `scripts/`: setup, doctor, demo, smoke test, test runner and brand assets.

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).

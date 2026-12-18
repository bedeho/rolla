# Third-party software in Rolla

Rolla itself is MIT-licensed (see `LICENSE`). The Mac app also contains the software below,
each under its own licence. In the app, these files are in
`Rolla.app/Contents/Resources/licenses/`.

| Component | Licence | Notes |
| --- | --- | --- |
| [FFmpeg](https://ffmpeg.org) 9.0.3 with [x264](https://www.videolan.org/developers/x264.html) | GPL 2.0 or later | A separate `ffmpeg` program that Rolla runs to read video, extract audio and frames, and encode clips. Built from unmodified sources by `scripts/build-ffmpeg.mjs`. The exact sources and build options are in `licenses/ffmpeg/FFmpeg-SOURCE.txt`; the source archives are published next to each Rolla download. |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) v1.5.5 | MIT | A separate program for local transcription. |
| OpenAI Whisper "small" model, in ggml format | MIT | The weights whisper.cpp uses. |
| [Electron](https://www.electronjs.org) and Chromium | MIT and others | Their notices are in `Rolla.app/Contents/Resources/LICENSE` and `LICENSES.chromium.html`. |
| [Manrope](https://fonts.google.com/specimen/Manrope) and [DM Mono](https://fonts.google.com/specimen/DM+Mono) fonts | SIL Open Font License 1.1 | Bundled through `@fontsource`. |
| JavaScript libraries (React, Mermaid, React Flow, better-sqlite3, the OpenAI Agents SDK, the Vercel AI SDK and their dependencies) | MIT, Apache 2.0, ISC, BSD and similar | Each package's licence is included with it inside the app (`app.asar`, under `node_modules`). |

When you run Rolla from source instead, `npm ci` downloads a development copy of ffmpeg
through the `ffmpeg-static` package. That build is only for use on your own machine; it is
never included in the Mac app.

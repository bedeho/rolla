# Third-party software in Rolla

Rolla itself is MIT-licensed (see `LICENSE`). The packaged app also contains the software below,
each under its own licence. In the app, these files are in its resources folder, under `licenses/`
(on macOS `Rolla.app/Contents/Resources/licenses/`; on Windows and Linux `resources/licenses/` in
the folder Rolla is installed to).

| Component | Licence | Notes |
| --- | --- | --- |
| [FFmpeg](https://ffmpeg.org) 9.0.3 with [x264](https://www.videolan.org/developers/x264.html) | GPL 2.0 or later | A separate `ffmpeg` program that Rolla runs to read video, extract audio and frames, and encode clips. Built from unmodified sources by `scripts/build-ffmpeg.mjs`. The exact sources and build options are in `licenses/ffmpeg/FFmpeg-SOURCE.txt`; the source archives are published next to each Rolla download. |
| [zlib](https://zlib.net) 1.3.1 (Windows only) | zlib licence | Built into the Windows `ffmpeg.exe`, which has no system zlib to use. Its licence is in `licenses/ffmpeg/zlib-LICENSE`. |
| [nv-codec-headers](https://github.com/FFmpeg/nv-codec-headers) 11.1.5.4 and [AMD AMF](https://github.com/GPUOpen-LibrariesAndSDKs/AMF) headers 1.5.2 (Windows and Linux only) | MIT | Headers that let ffmpeg use NVIDIA (NVENC) and AMD (AMF) hardware video encoders through the graphics driver, when the computer has one. Their notices are in `licenses/ffmpeg/nv-codec-headers-LICENSE` and `licenses/ffmpeg/AMF-LICENSE`. |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) v1.5.5 | MIT | A separate program for local transcription. |
| OpenAI Whisper "small" model, in ggml format | MIT | The weights whisper.cpp uses. Every package includes it. |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) (version in `yt-dlp/version.txt`) | Unlicense; its builds also contain GPL 3.0 or later parts | A separate program that Rolla runs to download the YouTube videos you add. yt-dlp's own build, with Python and the libraries it uses; their notices are in `yt-dlp/_internal/THIRD_PARTY_LICENSES.txt`. Its source archive is published next to each Rolla download. |
| [Electron](https://www.electronjs.org) and Chromium | MIT and others | Their notices are in the app's `LICENSE` and `LICENSES.chromium.html` (in `Rolla.app/Contents/Resources/` on macOS, next to `Rolla.exe` or `rolla` elsewhere). |
| [Manrope](https://fonts.google.com/specimen/Manrope) and [DM Mono](https://fonts.google.com/specimen/DM+Mono) fonts | SIL Open Font License 1.1 | Bundled through `@fontsource`. |
| [ELK](https://eclipse.dev/elk) through [elkjs](https://github.com/kieler/elkjs) 0.12.2 | Eclipse Public License 2.0 | Lays out flow charts. Unmodified; its source is at the second link, and its licence is with it inside the app (`app.asar`, under `node_modules/elkjs`). |
| [Dagre](https://github.com/dagrejs/dagre) through [dagre-d3-es](https://github.com/tbo47/dagre-es) 7.0.14, with parts of [Lodash](https://lodash.com) | MIT | The other way to lay out flow charts. Built into the app; their licence is at the end of this file. |
| JavaScript libraries (React, better-sqlite3, electron-updater, the OpenAI Agents SDK, the Vercel AI SDK and their dependencies) | MIT, Apache 2.0, ISC, BSD and similar | Each package's licence is included with it inside the app (`app.asar`, under `node_modules`). |

When you run Rolla from source instead, `npm ci` downloads a development copy of ffmpeg
through the `ffmpeg-static` package. That build is only for use on your own machine; it is
never included in the packaged app.

The phone app (`mobile/`) is packaged apart and has none of the above in it. It contains
[Capacitor](https://capacitorjs.com) (MIT) and, on Android, AndroidX (Apache 2.0) and Google's code
scanner, part of Google Play services under Google's own terms.

## Dagre and Lodash

Copyright (c) 2012-2014 Chris Pettitt (Dagre)

Copyright OpenJS Foundation and other contributors, https://openjsf.org (Lodash)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

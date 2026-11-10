# BJJ Instructional Analyser

Local-first Electron POC for analysing BJJ instructionals with timestamped transcripts and video stills.

## Development

Use Node 22 (the repository includes `.nvmrc`), then run:

```bash
npm install
npm run dev
```

`npm install` automatically rebuilds the SQLite native binding for Electron and provisions a pinned local `whisper.cpp` runtime plus the 466 MB small multilingual model under `resources/whisper/`. It requires macOS Command Line Tools, Git, and curl (all are standard on a development Mac).

The app starts with a secure API-key setting, a Videos library, and persistent analysis sessions. Original videos are never copied; generated assets and the SQLite database live in Electron's application-data directory.

## Media processing

`ffmpeg-static` supplies the development FFmpeg binary. Subtitle tracks are extracted first. If no timed subtitles exist, the processor extracts a 16 kHz mono WAV and invokes the locally provisioned small multilingual Whisper model. The runtime and model are gitignored development assets and are never uploaded to OpenAI.

Analysis chat starts technique questions with the relevant transcript when available. If the instructor leaves a detail unspoken or says something like “step here,” the model can use those timestamps to inspect the demonstration. Chat sends the question, retrieved text and any requested JPEG stills to OpenAI. FFmpeg extracts up to three stills per request, up to twelve per answer. The video and audio files stay on your device. An inline still can answer a question about a position, and a playable clip can answer one about a movement. Ask for just the image or clip to get a media-only reply. Click either to play the surrounding video. Add an OpenAI API key under **API key** to enable analyses.

## Programmatic folder imports

The main-process API exposes `window.bjj.library.importFolder(folder)` and
`window.bjj.library.importRoot(root)`. The latter makes one instructional for
each immediate subfolder, using the folder name. It recursively inspects files
by decoding their contents: only decodable multi-frame video is imported, and
only decodable images can be selected as a cover. When several covers are
available it favours explicitly named cover/poster images, then landscape and
resolution.

For a no-UI import, build first and run:

```bash
npm run build
npx electron . --import-instructionals-root="/absolute/path/to/Instructionals"
```

On macOS, grant the terminal/Electron access to iCloud Drive if the source is
there; the importer deliberately skips inaccessible files rather than adding
broken records.

## Checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

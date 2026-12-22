# YouTube instructionals

How Rolla adds YouTube playlists and videos. For the release job and commands, see
[DEVELOPMENT.md](../DEVELOPMENT.md#the-youtube-downloader).

## What the user gets

- **Add instructional** offers a folder or videos on this computer, a YouTube playlist, a YouTube video, or a BJJ Fanatics account.
- A playlist is one instructional, with its videos in the playlist's order. A single video is one too.
- The link is looked up first: title, channel, videos, length and size, and how many videos can't be had.
- Downloads run in the background, one video at a time. Each video is processed like any other as soon as it is there, with its YouTube chapters. The cover is YouTube's.
- The **Processing** tab of the Instructionals page, next to Library and Labels, is only there while there is something in it. It lists the downloads with all other background work: folders being read, BJJ Fanatics downloads and transcription. An instructional joins the library with its first video.
- Adding the same playlist again gets only the videos that are missing.

## Why the files are downloaded

Transcription, still frames, search, quizzes and phones all work on local files. With the videos on
disk, everything works without an API key, a server or a change to the rest of the app.

## Surviving a crash or a lost connection

- **The database says only what is wanted and what is done** (`youtube_imports`, `youtube_items`: queued, done, failed, skipped). What is in progress is never written down, so nothing has to be repaired after a crash.
- **Half a file** is in `.partial/<video id>/` in the instructional's folder. yt-dlp carries on from the bytes that are there.
- **A finished file** gets its name in one step, then is added to the library and marked done in one transaction. If Rolla ends between the two, the next run finds the file and only adds it.
- **yt-dlp ends by itself** when Rolla is killed, because nothing reads its output any more. Rolla waits 3 seconds after starting before it carries on.
- **A download that goes quiet** is ended and tried again.

## Telling what is wrong

`classify` in [ytdlp.ts](../../src/main/ytdlp.ts) sorts yt-dlp's errors. Some belong to one video and
the queue goes on without it; the others would stop every video, so they stop the queue.

| Problem | What Rolla does |
| --- | --- |
| `unavailable`: private, deleted, members only, age limit, blocked in the country | Skips the video and says so |
| `offline` | Waits, 10 seconds at first and up to 5 minutes, and carries on at once when the computer is back online |
| `limited`: YouTube turns the connection away | Waits 15 minutes at first, up to 4 hours |
| `disk`, `files` | Says so and tries again every 10 minutes |
| `outdated`: YouTube's answer made no sense to yt-dlp | Three tries, then the video fails. After two such videos in a row the downloader is to blame: the queue stops, the user is told that a Rolla update will fix it, and Rolla looks for one |

A new yt-dlp, which comes with a Rolla update, puts back in the queue what the old one failed on.

### Showing it

[activity.ts](../../src/shared/activity.ts) turns every kind of background work into the same rows, and each problem is a state of its row, not an alert:

- **Needs attention:** something stopped and won't start again without someone, or videos failed. Failed videos are grouped by reason. A dot on the tab's icon says there is something here.
- **In progress** and **Waiting:** the rest. Being offline or limited by YouTube is waiting, because it passes by itself.
- A toast tells of downloads that stopped, or of failed videos once the rest of an import is in, with a link to the tab.
- In a dialog, a line of text under the field says what is wrong (`FormError`). A playlist link pasted under Video, or the other way round, just switches.

### Reporting it

Problems that are Rolla's or YouTube's (`outdated`, `unknown`, `program`, `files`, and `limited` as a warning) go to Sentry, if crash reports are on: [youtube-report.ts](../../src/main/youtube-report.ts). A report holds the kind of problem, the yt-dlp version and yt-dlp's errors, without titles, ids, links or file names. Each kind is sent at most once in 6 hours, and the tags `youtube.problem`, `youtube.stopped` and `yt-dlp` can be filtered on.

## Running yt-dlp

- It is the folder build, not the single file, which unpacks itself on every start and can't be checked by macOS. Its zip has copies where `Python.framework` needs links; [scripts/lib/ytdlp.mjs](../../scripts/lib/ytdlp.mjs) puts them back, or `codesign` refuses the app.
- yt-dlp needs a JavaScript runtime for YouTube. Rolla's own program, started as Node, is that runtime.
- Rolla's ffmpeg joins picture and sound. The format is H.264 and AAC up to 1080p where YouTube has it, which plays without converting.
- `--ignore-config` keeps a user's own yt-dlp settings out. Links are read into ids first ([src/shared/youtube.ts](../../src/shared/youtube.ts)), and only ids are passed on.

## Limits

- Public and unlisted videos only. There is no YouTube sign-in and no use of browser cookies, which would put people's Google accounts at risk.
- A playlist is read when it is added. Videos added to it later come when it is added again.
- YouTube's terms generally forbid downloading without permission, and the videos belong to their creators. The dialog asks for videos the user has permission to download.
- An unsigned Mac build can only announce an update, not install it, so Mac users get a newer yt-dlp only by downloading Rolla again.

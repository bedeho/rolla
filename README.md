# Rolla

**Stop scrubbing through 8-hour instructionals. Get more out of the ones you own.**

You bought the instructionals. Rolla helps you learn them. Ask a question and it answers from what your instructors teach, then takes you to the exact moment in the video. It runs on your computer, on Mac, Windows and Linux, and it is free and open source.

[**Download Rolla**](https://github.com/bedeho/rolla/releases/latest) · [**Join the Discord**](https://discord.gg/mEstyPm8h6) · [rolla.one](https://rolla.one)

![Part of an answer about The Double Guard Pull System: the position, a clip you can play, and the options taught from it](docs/screens/answer.webp)

> **Early access.** Rolla is young and moving fast. Come say hi, share what you're studying and tell us what breaks on [Discord](https://discord.gg/mEstyPm8h6).

## What you get

### An answer, and the moment it's taught

Ask about a technique, a position, a whole game plan or a mistake you keep making. Rolla reads every instructional you own, looks at the video when words aren't enough, and answers with clips you can play on the spot. You hear it from the instructors you chose to learn from, not from random videos online.

Follow-up questions keep the context, and every conversation is saved so you can come back to it.

### The whole system on one page

![A flow chart of the De La Riva double guard attacks in The Double Guard Pull System: each position with its clip, and arrows marked with who moves](docs/screens/flowchart.webp)

An instructional is hours of video, but the system inside it fits on a page. Ask Rolla to map one and it draws the positions, what your opponent does from each, and what you do next. Every arrow says who moves. Click a position to play the clip that teaches it, or save the chart as a PDF to take to training.

### Questions while you watch

![The player showing The Double Guard Pull System with subtitles and chapter marks on the timeline](docs/screens/player.webp)

<p>
  <img src="docs/screens/outline.webp" alt="The chapter outline of The Double Guard Pull System, with the chapter being played marked" width="49%">
  <img src="docs/screens/watch-conversation.webp" alt="A conversation beside the same instructional, with an answer and a clip" width="49%">
</p>

Open instructionals in tabs and jump straight to any chapter. Rolla remembers what you've watched and where you stopped. Each instructional has its own conversation beside the player, so you can ask about what you're watching without leaving it.

### It sticks before you roll

![A quiz question on the De La Riva double guard, answered correctly, with the explanation and the clip that teaches it](docs/screens/quiz.webp)

Pick a topic and a learning goal, and Rolla writes a quiz from your instructionals. Every answer comes with a short explanation and the clip where it's taught, so a wrong answer sends you straight back to the right moment.

Rolla can also stop now and then as you watch, with one short question on what you just saw. Your results show which parts to watch again. The **Quiz** button in the player sets this for each instructional, or turns it off.

### A big library you can find things in

![The library searched for "double guard": one of 147 instructionals found, with its instructor, academy and technique areas beside it](docs/screens/library.webp)

Rolla labels every instructional with its instructor, its academy or platform, and the techniques it covers. It knows about 150 instructors, 30 academies and platforms and 200 techniques. Browse by technique area, filter by label, or add labels of your own.

Bought it on BJJ Fanatics? Sign in to your account from Rolla and it lists everything you bought. Pick one and Rolla downloads it and adds it to your library, with every chapter in place. You sign in on BJJ Fanatics' own page, so your password goes only to them. Rolla isn't affiliated with BJJ Fanatics.

You can add a YouTube playlist or a single video the same way: paste its link, and Rolla downloads it as one instructional, with YouTube's cover and chapters. Downloads run in the background and carry on where they were after a lost connection or a restart. Only add videos you have permission to download.

### Your library on your phone

Turn on **Phone** in Rolla and scan the code. Your phone plays straight from your computer, with the same chapters, subtitles and speeds, and it picks up where you stopped. There is nothing to install from an app store, on iPhone or Android. Your computer has to be on with Rolla open.

### Free to use

Rolla is free, and you don't need an account. New installs get some free credit for answers, quizzes and flow charts. After that you use your own OpenAI key, and OpenAI bills you for what you use. Watching, browsing and transcribing never cost anything.

## Get Rolla

Download Rolla for your computer from the [Releases page](https://github.com/bedeho/rolla/releases):

| Computer | Download |
| --- | --- |
| Mac with Apple Silicon (M1 or later), macOS 12+ | `Rolla-<version>-mac-arm64.dmg`: open it and drag Rolla into Applications |
| Mac with an Intel processor, macOS 12+ | `Rolla-<version>-mac-x64.dmg`: open it and drag Rolla into Applications |
| Windows 10 or 11 (x64) | `Rolla-<version>-windows-x64-setup.exe` |
| Linux (x64) | `Rolla-<version>-linux-x86_64.AppImage` (make it executable with `chmod +x`, then run it), or the `.deb` for Debian and Ubuntu (`sudo apt install ./Rolla-*.deb`) |

Rolla transcribes with a speech model (465 MB). The Mac app and the AppImage have it inside, which makes them the bigger downloads. The Windows installer and the `.deb` download it while installing instead, so installing them needs an internet connection and takes a few minutes. If the model goes missing, videos without subtitles can't be transcribed until you install Rolla again; videos with subtitles don't need it.

The downloads aren't signed yet, so your system warns about them the first time:

- **macOS:** after dragging Rolla into Applications, open it and click **Done** when macOS says it can't verify Rolla. Then go to **System Settings → Privacy & Security**, scroll down to the message about Rolla, click **Open Anyway** and confirm. After that Rolla opens normally.
- **Windows:** when SmartScreen says it protected your PC, click **More info**, then **Run anyway**.

**Updates:** Rolla checks for new versions by itself. On Windows and Linux it downloads them in the background and installs them the next time you quit; **Restart to update** in the top bar installs one at once. On a Mac, **Rolla x.y.z is out** appears in the top bar instead and opens the download page (Macs only let signed apps update themselves).

### Your first answer in five minutes

Rolla's **Get started** page walks you through it:

1. **Add an instructional.** Choose a folder of videos, or a folder of such folders, one per instructional. No videos to hand? Click **Try with a sample**: a tiny made-up instructional with two short videos (the picture is a test pattern, so ask about what's said, not what's shown).
2. **Let Rolla transcribe it.** Videos with subtitles are ready in seconds; others are transcribed on your computer, which can take a few minutes per video.
3. **Turn on AI answers** (unless you have free credit). Click **Set up AI access**, paste your own API key under **Your own API key** and click **Save key**. Rolla works with OpenAI keys, from [platform.openai.com/api-keys](https://platform.openai.com/api-keys), which cover chat, quizzes and flow charts. Rolla checks that your account can use the models it needs. A Rolla plan, with no key to manage, is coming soon.

Then ask your first question, for example *"How do I set up the kimura from closed guard?"*, and click a clip in the answer to watch that moment.

## Join the community

Rolla is built in the open with the people who use it. On [Discord](https://discord.gg/mEstyPm8h6) you can ask for help, suggest features, share what you're studying and hear about new releases first. You can also use the **Discord** and **Feedback** buttons in the app's top bar.

[**Download Rolla**](https://github.com/bedeho/rolla/releases/latest) · [**Join the Discord**](https://discord.gg/mEstyPm8h6)

## Your videos stay yours

Rolla never copies, uploads or changes your videos. It reads them where they are: on your computer, on an external or network drive, or in a cloud folder such as iCloud Drive, Dropbox, Google Drive or OneDrive.

Transcripts are made on your computer, from the video's subtitles or with local speech recognition ([whisper.cpp](https://github.com/ggml-org/whisper.cpp)). That costs nothing and needs no internet.

Only when you ask a question, make a quiz, draw a flow chart or play a video with its watch quiz on does Rolla send anything to an AI provider, OpenAI. The watch quiz is on until you turn it off in the player: the first time you play a video, Rolla sends that video's transcript and chapter titles once, to write its questions.

| Stays on your computer | Sent to OpenAI (only for chat, quizzes and flow charts) |
| --- | --- |
| Your video and audio files | Your question and the conversation so far |
| Transcripts and your library | Transcript excerpts relevant to the question |
| Your API key (encrypted with your system's keychain) | Up to 3 still frames per request and 12 per answer, when Rolla needs to see the video |

**Your own key:** with your own OpenAI key, OpenAI bills your account for each answer, quiz and flow chart at [their API prices](https://openai.com/api/pricing/). Requests with your own key go straight to OpenAI. Longer conversations and higher effort cost more.

**Free credit:** builds of Rolla connected to a Rolla credits server give each new computer some free credit, so you can try chat, quizzes and flow charts without a key. On credit the server chooses the model and effort (now the cheapest model, Luna), so the app offers no model or effort choice until you add your own key. Requests then go through that server to OpenAI, which sees the same content as above. Once you save a key, your key is used instead and requests skip the server. Rolla works without the server too: with it down, your own key keeps working. The server keeps a hash that identifies the computer and what each request cost, never your questions or answers. A meter in the top bar shows what's left.

**Rolla account:** in **AI access** you can sign in with your email and a code we send you. Your credit then goes with you to any computer you sign in on, and the Rolla team can reach you about your account. The server keeps your address, and uses it only for that.

**Feedback:** the Feedback button sends what you write, the email you give (if any), and the app's version and platform to the Rolla team. Nothing else is attached.

**Crash reports:** when something in Rolla breaks, it sends a report to the Rolla team through [Sentry](https://sentry.io), so the bug can be found and fixed. A report holds the error, where in Rolla's code it happened, the last few things the app did before it, and your app version, macOS version and type of Mac. Before it leaves your Mac, Rolla removes your home folder, user name, drive names, email addresses and API keys from it. Rolla also reports YouTube downloads that fail because of a problem in Rolla or a change at YouTube: what kind of problem it was and the downloader's error message, never which video or playlist. Reports never include your videos, questions, answers or transcripts, and no IP address is kept. To turn them off, open **Feedback** and untick **Send crash reports automatically**.

**Phone:** when you watch on your phone, video goes from your computer straight to the phone, encrypted. Rolla's server only introduces the two and never sees the video.

## For developers and contributors

Rolla is open source under the [MIT License](LICENSE). Running from source, configuration, troubleshooting, building and releasing the app, and licenses are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Notices for the third-party software Rolla uses are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## No warranty

Rolla is provided as is, without warranty of any kind, and you use it at your own risk. We can't take responsibility for how it is used or for any loss that comes from using it, including, but not limited to, loss from cyber security failures such as stolen API keys, unauthorised access or unexpected provider charges. See [DISCLAIMER.md](DISCLAIMER.md) for the full text.

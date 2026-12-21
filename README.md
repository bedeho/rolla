# Rolla

**Turn the BJJ instructionals you own into a training partner you can question.**

Rolla is a desktop app for Mac, Windows and Linux that watches your instructionals with you. Point it at your videos and ask things like *"How do I finish the kimura if they straighten their arm?"*. Rolla answers from what your instructors actually teach and links every answer to the exact moment in the video, so you can watch it straight away.

[**Download**](https://github.com/bedeho/rolla/releases) · [**Join the Discord**](https://discord.gg/mEstyPm8h6)

![A Rolla answer about the closed-guard kimura, with a playable clip from the instructional](docs/chat.png)

> **Early access.** Rolla is young and moving fast. It runs on Macs (Apple Silicon and Intel), Windows and Linux. Come say hi, share what you're studying and tell us what breaks on [Discord](https://discord.gg/mEstyPm8h6).

## What you can do with it

### Ask anything about your library

Ask about a technique, a position, a whole game plan or a mistake you keep making. Rolla searches the transcripts of every instructional you own, looks at the video when it needs to, and writes an answer with clips you can play on the spot. Follow-up questions keep the context, and every conversation is saved so you can come back to it.

### Quiz yourself on what you watched

![A Rolla quiz question about switching from the hip bump sweep to the kimura, with feedback and the clip that teaches it](docs/quiz.png)

Pick a topic and a learning goal and Rolla writes a quiz from your instructionals. Every answer comes with a short explanation and the clip where it's taught, so a wrong answer sends you straight back to the right moment.

### See how positions connect

Ask Rolla to draw how techniques flow into each other (*"how do the hip bump sweep, kimura and guillotine connect?"*) and it maps them as a diagram. Each step links to the video that shows it.

### Find anything in a big library

![The Labels page: every instructor, academy and technique Rolla knows](docs/labels.png)

Rolla labels every instructional with its instructor, academy or platform, and the techniques it covers. It knows about 150 instructors, 30 academies and platforms (AOJ, Atos, Submeta, BJJ Fanatics…) and 200 techniques. Browse your library by technique area, filter by label, or add your own labels.

### Watch like a student

Open instructionals in tabs, jump between chapters, and play any moment Rolla cites in the built-in player.

As you watch, Rolla stops now and then with one short question on the main idea of what you just saw: after each chapter, or at random moments. You get three answers to pick from, or you can skip. The questions change from one viewing to the next. Your results show which parts to watch again and take you straight there. The **Quiz** button in the player sets this for each instructional, or turns it off. The **Quizzes** page keeps the results for every instructional under **From watching**. With no credit left your videos play as before: the quiz pauses, and the Quiz button says why.

## Your videos stay yours

Rolla never copies, uploads or changes your videos. It reads them where they are: on your computer, on an external or network drive, or in a cloud folder such as iCloud Drive, Dropbox, Google Drive or OneDrive.

Transcripts are made on your computer, from the video's subtitles or with local speech recognition ([whisper.cpp](https://github.com/ggml-org/whisper.cpp)). That costs nothing and needs no internet.

Only when you ask a question, make a quiz, draw a diagram or play a video with its watch quiz on does Rolla send anything to an AI provider, OpenAI. The watch quiz is on until you turn it off in the player: the first time you play a video, Rolla sends that video's transcript and chapter titles once, to write its questions.

| Stays on your computer | Sent to OpenAI (only for chat, quizzes and diagrams) |
| --- | --- |
| Your video and audio files | Your question and the conversation so far |
| Transcripts and your library | Transcript excerpts relevant to the question |
| Your API key (encrypted with your system's keychain) | Up to 3 still frames per request and 12 per answer, when Rolla needs to see the video |

**Your own key:** with your own OpenAI key, OpenAI bills your account for each answer, quiz and diagram at [their API prices](https://openai.com/api/pricing/). Requests with your own key go straight to OpenAI. Longer conversations and higher effort cost more.

**Free credit:** builds of Rolla connected to a Rolla credits server give each new computer some free credit, so you can try chat, quizzes and diagrams without a key. On credit the server chooses the model and effort (now the cheapest model, Luna), so the app offers no model or effort choice until you add your own key. Requests then go through that server to OpenAI, which sees the same content as above. Once you save a key, your key is used instead and requests skip the server. Rolla works without the server too: with it down, your own key keeps working. The server keeps a hash that identifies the computer and what each request cost, never your questions or answers. A meter in the top bar shows what's left.

**Rolla account:** in **AI access** you can sign in with your email and a code we send you. Your credit then goes with you to any computer you sign in on, and the Rolla team can reach you about your account. The server keeps your address, and uses it only for that.

**Feedback:** the Feedback button sends what you write, the email you give (if any), and the app's version and platform to the Rolla team. Nothing else is attached.

**Crash reports:** when something in Rolla breaks, it sends a report to the Rolla team through [Sentry](https://sentry.io), so the bug can be found and fixed. A report holds the error, where in Rolla's code it happened, the last few things the app did before it, and your app version, macOS version and type of Mac. Before it leaves your Mac, Rolla removes your home folder, user name, drive names, email addresses and API keys from it. Reports never include your videos, questions, answers or transcripts, and no IP address is kept. To turn them off, open **Feedback** and untick **Send crash reports automatically**.

## Install

![Rolla's Get started page: add an instructional, let Rolla transcribe it, turn on AI answers](docs/get-started.png)

Download Rolla for your computer from the [Releases page](https://github.com/bedeho/rolla/releases):

| Computer | Download |
| --- | --- |
| Mac with Apple Silicon (M1 or later), macOS 12+ | `Rolla-<version>-mac-arm64.pkg`: open it and follow the installer |
| Mac with an Intel processor, macOS 12+ | `Rolla-<version>-mac-x64.pkg`: open it and follow the installer |
| Windows 10 or 11 (x64) | `Rolla-<version>-windows-x64-setup.exe` |
| Linux (x64) | `Rolla-<version>-linux-x86_64.AppImage` (make it executable with `chmod +x`, then run it), or the `.deb` for Debian and Ubuntu (`sudo apt install ./Rolla-*.deb`) |

The installer also downloads the speech model Rolla transcribes with (465 MB), so installing needs an internet connection and takes a few minutes. The AppImage has the model inside instead, which makes it the bigger download. If the model goes missing, videos without subtitles can't be transcribed until you install Rolla again; videos with subtitles don't need it.

The downloads aren't signed yet, so your system warns about them the first time:

- **macOS:** open the `.pkg` and click **Done** when macOS says it can't verify it. Then go to **System Settings → Privacy & Security**, scroll down to the message about the installer, click **Open Anyway** and confirm. Rolla itself then opens normally.
- **Windows:** when SmartScreen says it protected your PC, click **More info**, then **Run anyway**.

**Updates:** Rolla checks for new versions by itself. On Windows and Linux it downloads them in the background and installs them the next time you quit; **Restart to update** in the top bar installs one at once. On a Mac, **Rolla x.y.z is out** appears in the top bar instead and opens the download page (Macs only let signed apps update themselves).

### Your first answer in five minutes

Rolla's **Get started** page walks you through it:

1. **Add an instructional.** Choose a folder of videos, or a folder of such folders, one per instructional. No videos to hand? Click **Try with a sample**: a tiny made-up instructional with two short videos (the picture is a test pattern, so ask about what's said, not what's shown).
2. **Let Rolla transcribe it.** Videos with subtitles are ready in seconds; others are transcribed on your computer, which can take a few minutes per video.
3. **Turn on AI answers** (unless you have free credit). Click **Set up AI access**, paste your own API key under **Your own API key** and click **Save key**. Rolla works with OpenAI keys, from [platform.openai.com/api-keys](https://platform.openai.com/api-keys), which cover chat, quizzes and diagrams. Rolla checks that your account can use the models it needs. A Rolla plan, with no key to manage, is coming soon.

Then ask your first question, for example *"How do I set up the kimura from closed guard?"*, and click a clip in the answer to watch that moment.

## Community

Rolla is built in the open with the people who use it. On [Discord](https://discord.gg/mEstyPm8h6) you can ask for help, suggest features, share what you're studying and hear about new releases first. You can also use the **Discord** and **Feedback** buttons in the app's top bar.

## For developers

Running from source, configuration, troubleshooting, building and releasing the app, and licenses are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

Rolla is released under the [MIT License](LICENSE).

## No warranty

Rolla is provided as is, without warranty of any kind, and you use it at your own risk. We can't take responsibility for how it is used or for any loss that comes from using it, including, but not limited to, loss from cyber security failures such as stolen API keys, unauthorised access or unexpected provider charges. See [DISCLAIMER.md](DISCLAIMER.md) for the full text.

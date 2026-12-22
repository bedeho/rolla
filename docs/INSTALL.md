# Install Rolla

Download Rolla for your computer from the [Releases page](https://github.com/bedeho/rolla/releases):

| Computer | Download |
| --- | --- |
| Mac with Apple Silicon (M1 or later), macOS 12+ | `Rolla-<version>-mac-arm64.dmg`: open it and drag Rolla into Applications |
| Mac with an Intel processor, macOS 12+ | `Rolla-<version>-mac-x64.dmg`: open it and drag Rolla into Applications |
| Windows 10 or 11 (x64) | `Rolla-<version>-windows-x64-setup.exe` |
| Linux (x64) | `Rolla-<version>-linux-x86_64.AppImage` (make it executable with `chmod +x`, then run it), or the `.deb` for Debian and Ubuntu (`sudo apt install ./Rolla-*.deb`) |

## The speech model

Rolla transcribes with a speech model (465 MB). The Mac app and the AppImage have it inside, which makes them the bigger downloads. The Windows installer and the `.deb` download it while installing instead, so installing them needs an internet connection and takes a few minutes. If the model goes missing, videos without subtitles can't be transcribed until you install Rolla again; videos with subtitles don't need it.

## Opening it the first time

- **macOS:** drag Rolla into Applications and open it from there. The app is signed and checked by Apple, so macOS only asks whether you want to open an app downloaded from the internet: click **Open**.
- **Windows:** the installer isn't signed yet, so SmartScreen says it protected your PC. Click **More info**, then **Run anyway**.

## Updates

Rolla checks for new versions by itself, shortly after it opens and then every hour. It downloads them in the background, with the progress in the top bar, and installs them the next time you quit; **Restart to update** in the top bar installs one at once, and asks first if that would interrupt something.

To check yourself, choose **Check for Updates…** in the Rolla menu on a Mac or the Help menu on Linux (press Alt to show it), or **Check for updates** under **Feedback** on any system.

Rolla 0.3.2 and older can't update themselves on a Mac, because they weren't signed. There, **Rolla x.y.z is out** in the top bar opens the download page: download the new `.dmg` and drag Rolla into Applications, replacing the old one. Your library stays where it is, and later updates install by themselves.

## Your first answer in five minutes

Rolla's **Get started** page walks you through it:

1. **Add an instructional.** Choose a folder of videos, or a folder of such folders, one per instructional. No videos to hand? Click **Try with a sample**: a tiny made-up instructional with two short videos (the picture is a test pattern, so ask about what's said, not what's shown).
2. **Let Rolla transcribe it.** Videos with subtitles are ready in seconds; others are transcribed on your computer, which can take a few minutes per video.
3. **Turn on AI answers** (unless you have free credit). Click **Set up AI access**, paste your own API key under **Your own API key** and click **Save key**. Rolla works with OpenAI keys, from [platform.openai.com/api-keys](https://platform.openai.com/api-keys), which cover chat, quizzes and flow charts. Rolla checks that your account can use the models it needs. A Rolla plan, with no key to manage, is coming soon.

Then ask your first question, for example *"How do I set up the kimura from closed guard?"*, and click a clip in the answer to watch that moment.

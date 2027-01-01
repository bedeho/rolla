# Install Rolla

On Windows, get Rolla from the [Microsoft Store](https://apps.microsoft.com/detail/9MT18HJ8LTMH). For everything else, download it from the [Releases page](https://github.com/bedeho/rolla/releases):

| Computer | Download |
| --- | --- |
| Mac with Apple Silicon (M1 or later), macOS 12+ | `Rolla-<version>-mac-arm64.dmg`: open it and drag Rolla into Applications |
| Mac with an Intel processor, macOS 12+ | `Rolla-<version>-mac-x64.dmg`: open it and drag Rolla into Applications |
| Windows 10 or 11 (x64), without the Store | `Rolla-<version>-windows-x64-setup.exe` |
| Linux (x64) | `Rolla-<version>-linux-x86_64.AppImage` (make it executable with `chmod +x`, then run it), or the `.deb` for Debian and Ubuntu (`sudo apt install ./Rolla-*.deb`) |

## The speech model

Every download carries the speech model Rolla transcribes with (465 MB), which is most of its size. Installing needs no internet connection. If the model goes missing, videos without subtitles can't be transcribed until you install Rolla again; videos with subtitles don't need it.

## Opening it the first time

- **macOS:** drag Rolla into Applications and open it from there. The app is signed and checked by Apple, so macOS only asks whether you want to open an app downloaded from the internet: click **Open**.
- **Windows, from the Store:** Microsoft has signed it, so Windows shows no warnings.
- **Windows, with the installer:** it isn't signed yet, so Edge holds the download back (choose **Keep**) and SmartScreen says it protected your PC. Click **More info**, then **Run anyway**.

The Store's Rolla and the installer's keep separate libraries. If you already use one, stay with it: the other starts empty ([the differences](MICROSOFT_STORE.md)).

## Closing and quitting

Closing the window only hides it: Rolla keeps running, so transcription, downloads and your phone carry on. Open Rolla again and the window comes back as you left it.

- **macOS:** click Rolla in the Dock to bring it back. To quit, choose **Quit Rolla** in the Rolla menu (⌘Q).
- **Windows and Linux:** click Rolla's icon beside the clock to bring it back (Windows may keep it under the **^** arrow). To quit, right-click the icon and choose **Quit Rolla**. A Linux desktop that shows no such icons brings the window back when you open Rolla again, and quits with Ctrl+Q.

Rolla asks before it quits if you watch on a phone, which can't connect until you open Rolla again.

## Updates

The Microsoft Store updates the Rolla you got there. Any other Rolla checks for new versions by itself, shortly after it opens and then every hour. It downloads them in the background, with the progress in the top bar, and installs them the next time you quit; **Restart to update** in the top bar installs one at once, and asks first if that would interrupt something.

To check yourself, choose **Check for Updates…** in the Rolla menu on a Mac. On Windows and Linux, right-click Rolla's icon beside the clock and choose it there; on Linux it is also in the Help menu (press Alt to show it).

Rolla 0.3.2 and older can't update themselves on a Mac, because they weren't signed. There, **Rolla x.y.z is out** in the top bar opens the download page: download the new `.dmg` and drag Rolla into Applications, replacing the old one. Your library stays where it is, and later updates install by themselves.

## Your first answer in five minutes

Rolla's **Get started** page walks you through it:

1. **Add an instructional.** Choose a folder of videos, or a folder of such folders, one per instructional.
2. **Let Rolla transcribe it.** Videos with subtitles are ready in seconds; others are transcribed on your computer, which can take a few minutes per video.
3. **Create your Rolla account.** Click **Sign up**, type the code we email you, and choose a handle. That gives you free credit, and lets you connect your phone. Or click **Use my own OpenAI key**, paste it and click **Save key**: answers then need no account. Rolla works with OpenAI keys, from [platform.openai.com/api-keys](https://platform.openai.com/api-keys), which cover chat, quizzes and flow charts. Rolla checks that your account can use the models it needs. A Rolla plan, with no key to manage, is coming soon.
4. **Ask your first question.** Rolla suggests one about your own instructional; click **Ask**, or **Ask something else** to write your own, for example *"How do I set up the kimura from closed guard?"*. Click a clip in the answer to watch that moment.

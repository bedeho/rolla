# Rolla in the Microsoft Store

Microsoft signs what its Store gives people, so Windows shows none of the warnings that the installer from the website gets. The Store's Rolla is made from the same code as every other, with these differences:

| | From the website | From the Microsoft Store |
| --- | --- | --- |
| Updates | Rolla updates itself from GitHub | The Store does it |
| Its data | `%APPDATA%\Rolla` | `%LOCALAPPDATA%\Packages\Arevo.Rolla_mwdw4rf2g6fbj\LocalState\Rolla` |
| Uninstalling | Leaves the data | **Deletes the data**, with everything downloaded from YouTube and BJJ Fanatics. Videos added from a folder stay |

From the Store's web page, people download a file of under 1 MB that Microsoft has signed, and it installs Rolla and opens it. From the Store app they press Get, then Open.

Someone can have both. Each has its own library, and neither sees the other's.

YouTube import is in both. If Microsoft turns Rolla down for it, the import has to come out of this package. YouTube changes often need a new downloader, and here that has to pass Microsoft's review first, so the import can stay broken for longer than in the Rolla from the website.

## The package

Every release build makes it: the run of [release.yml](../.github/workflows/release.yml) for the version's tag keeps it for 30 days as `microsoft-store`. It isn't among the release's files, because Windows refuses it until Microsoft has signed it.

The workflow signs a copy with a certificate made on the spot, installs that, opens it from Start, and tests it like the installer. Then the Windows App Certification Kit, Microsoft's own tool, checks the package as the Store will ([store-test.ps1](../scripts/store-test.ps1)).

To make one on a Windows computer that is set up for `npm run dist` ([Building the app](DEVELOPMENT.md#building-the-app)):

```bash
npm run dist -- --store
```

Its identity is `microsoftStore` in [app.config.json](../app.config.json), from the **Product identity** page in [Partner Center](https://partner.microsoft.com/dashboard/products/9MT18HJ8LTMH/identity). The Store refuses a package with any other.

## Submitting it

Submitting is the owner's to do. In Partner Center, open **Rolla** and press **Start submission**.

**Before the first time**

- **The publisher's name** in Partner Center must be the `publisherName` in app.config.json, or the Store refuses the package. It is Bedeho Mender, as in the privacy policy. "Arevo" in the package's identity is what the account was first called; it stays, and people don't see it.
- **Account type.** The account is an individual one. Microsoft asks for a company account when the publisher's name reads like a business, or when someone publishes as part of their trade (policy 10.14).

**Pricing and availability:** free, every market. To try it with a few people first, make it private or leave it out of search.

**Properties**

| Field | Answer |
| --- | --- |
| Category | Sports, or Education |
| Collects personal information | Yes |
| Privacy policy | `https://rolla.one/privacy` |
| Website | `https://rolla.one` |
| Support contact | `https://github.com/bedeho/rolla/issues`, or an email address |

**Age ratings:** a questionnaire. Rolla has no violence beyond the sport in people's own videos, no chat between people, and sells nothing. Say that it uses AI to answer questions.

**Packages:** upload the `.appx`. Windows desktop only.

**Submission options**

- **Restricted capabilities:** `runFullTrust` needs a reason, which a person at Microsoft reads:

  > Rolla is a desktop app made with Electron. It reads the videos in folders the user chooses, on any drive, and runs its own copies of ffmpeg and whisper.cpp to play and transcribe them on the computer. That needs full trust. It asks for no administrator rights and installs no services or drivers.

- **Notes for certification:**

  > Rolla works with video files the user already has. To try it: open Rolla, agree to the notice, choose Add instructional > Folder or videos, and pick any video with speech. Rolla transcribes it on the computer, which takes a few minutes. Then open it, or ask a question about it in Conversations.
  >
  > Adding, transcribing and watching videos needs no account. For AI answers, press Sign up in the top bar and use any email address: a code arrives at once, there is no password, and the new account gets free credit.
  >
  > Live generative AI: answers, quizzes and flow charts are written by OpenAI's models from the user's question and the transcripts of the user's own videos. To report an answer, press Feedback in the top bar.
  >
  > Two other ways to add videos are optional. "BJJ Fanatics account" lists and downloads the instructionals that person bought there, after they sign in on BJJ Fanatics' own page. "YouTube playlist" and "YouTube video" download public videos from a link the person gives, with the open-source program yt-dlp, for watching in Rolla on that computer.

- **Generative AI:** where the form asks, say yes. The description must say so too (policy 11.16), and the one below does.

## The listing

**Name:** Rolla

**Short description**

> Ask your BJJ instructionals a question, get the answer from your instructors, and watch the exact moment they teach it.

**Description**

> Stop scrubbing through 8-hour instructionals. Rolla turns the BJJ videos you own into a library you can search and question.
>
> Ask "how do I finish the kimura if they straighten their arm?" and get an answer from the instructors you chose to learn from, with clips that jump straight to the moment they teach it.
>
> Quiz yourself after you watch. A wrong answer takes you back to the clip that explains it.
>
> See how your game fits together: Rolla draws how sweeps, submissions and transitions connect, and each step links to its video.
>
> Rolla never copies, uploads or changes your videos, and it makes the transcripts on your computer. It supplies no videos: it works with the ones you have.
>
> Uses generative AI. Answers, quizzes, flow charts and chapters are written by OpenAI's models and can be wrong. For those, Rolla sends OpenAI your question, the transcripts or the parts of them that matter, and sometimes images from the instructional. You can report an answer with Feedback in the top bar. You start with some free credit; after that you need your own OpenAI key, which OpenAI bills you for.
>
> Rolla is free and open source.

**What's new:** the release notes.

**Search terms:** jiu jitsu, bjj, grappling, no gi, instructional, wrestling, video notes

**Screenshots:** at least one, 1366 x 768 or larger, PNG. Four or more is better: an answer with clips, a quiz, a flow chart, the library. Only with footage and covers whose owner agreed.

## After it is approved

It has been in the Store since 26 December 2026, at `https://apps.microsoft.com/detail/9MT18HJ8LTMH`, which is where the website sends people on Windows. For each later version, press **Update** in Partner Center and upload the new package.

The rules here were read in version 7.20 of the [Store policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies), on 25 December 2026. Check them when you submit: they change.

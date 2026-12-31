# Privacy and cost

Your videos stay yours: Rolla never copies, uploads or changes your videos. It reads them where they are: on your computer, on an external or network drive, or in a cloud folder such as iCloud Drive, Dropbox, Google Drive or OneDrive.

Transcripts are made on your computer, from the video's subtitles or with local speech recognition ([whisper.cpp](https://github.com/ggml-org/whisper.cpp)). That costs nothing and needs no internet.

Only when you ask a question, make a quiz, draw a flow chart, press **Generate chapters** or play a video with its watch quiz on does Rolla send anything to an AI provider, OpenAI. The watch quiz is on until you turn it off in the player: the first time you play a video, Rolla sends that video's transcript and chapter titles once, to write its questions. **Picture questions**, in the player's quiz menu, are off until you turn them on: Rolla then also sends the transcript once more and, for about every other chapter, stills from it, to write a question about one of them. **Generate chapters** sends the transcript of each long video without chapters once. **Make the flow chart** sends the transcripts of all the instructional's videos, and images from them where the words don't say enough.

| Stays on your computer | Sent to OpenAI (only for chat, quizzes, flow charts and chapters) |
| --- | --- |
| Your video and audio files | Your question and the conversation so far |
| Transcripts and your library | Transcript excerpts relevant to the question; a video's whole transcript for its watch quiz or its chapters; an instructional's whole transcripts for its flow chart |
| Your API key (encrypted with your system's keychain) | Images from the instructional, when Rolla needs to see the video |

**Your own key:** with your own OpenAI key, OpenAI bills your account for each answer, quiz and flow chart at [their API prices](https://openai.com/api/pricing/). Requests with your own key go straight to OpenAI. Longer conversations cost more.

**Free credit:** builds of Rolla connected to a Rolla credits server give each new computer some free credit, so you can try chat, quizzes and flow charts without a key. On credit the server chooses the AI model, now Terra for chat, Sol for flow charts and the cheapest one, Luna, for the rest. Requests then go through that server to OpenAI, which sees the same content as above. Once you save a key, your key is used instead and your AI requests skip the server. Rolla works without the server too: with it down, your own key keeps working. So that each computer gets its credit once, the server keeps a code that identifies the computer, made from its hardware id on a Mac and from a random number on Windows and Linux. It keeps what each request cost, too. It also keeps what was asked and answered for 30 days, without the still frames, to find and fix problems. Requests for chapters and flow charts of a whole instructional are left out of that: their transcripts and answers are never kept. A meter in the top bar shows what's left.

**Rolla account:** in **AI access** you can sign in with your email and a code we send you. Your credit then goes with you to any computer you sign in on, and the Rolla team can reach you about your account. The server keeps your address, and uses it only for that.

**Feedback:** the Feedback button sends what you write, the email you give (if any), and the app's version and platform to the Rolla team. Your message is kept with a scrambled network address (see below). Nothing else is attached.

**Reporting a quiz question:** an AI writes the quiz questions. In the phone app you can report one that is offensive or incorrect. That sends the question, its answers and explanation, which of the two you picked, and the app's version and kind of phone (iPhone or Android) to the Rolla team. It is kept like feedback, with a scrambled network address (see below). Nothing else from your library is sent.

**Counting downloads and installs:** the download buttons on [rolla.one](https://rolla.one) go through Rolla's server, which adds one to the day's number for that kind of computer and sends you on to GitHub. It keeps nothing about you. Each computer that starts on free credit also counts as one install.

**Which days you open Rolla:** Rolla asks once if you want to share this, and shares nothing unless you say yes. If you do, then on each day you open it, Rolla sends its server a random number made for this, its version, and whether your computer runs Mac, Windows or Linux. That shows how many people keep using Rolla. The number is on nothing else Rolla sends, so it doesn't lead to your account, your credit or your email. To stop, untick **Share Which Days I Open Rolla** in Rolla's menu (see below): the server then deletes every day you shared.

**Network address:** like any website, Rolla's server sees the address your internet connection has. It keeps only a scrambled form, which can't be read back without a key the server holds, and only with free credit, sign-ins, plan requests, feedback and reported questions, to limit how many come from one place. It keeps none with downloads or with the days you share.

**Crash reports:** when something in Rolla breaks, it sends a report to the Rolla team through [Sentry](https://sentry.io), so the bug can be found and fixed. A report holds the error, where in Rolla's code it happened, the last few things the app did before it, and your app version, macOS version and type of Mac. Before it leaves your Mac, Rolla removes your home folder, user name, drive names, email addresses and API keys from it. Rolla also reports YouTube downloads that fail because of a problem in Rolla or a change at YouTube: what kind of problem it was and the downloader's error message, never which video or playlist. Reports never include your videos, questions, answers or transcripts, and no IP address is kept. To turn them off, untick **Send Crash Reports Automatically** in Rolla's menu.

**Where Rolla's menu is:** on a Mac, **Rolla** at the top left of the screen. On Windows, right-click Rolla's icon beside the clock (it may be under the **^** arrow). On Linux, do the same, or press Alt in Rolla's window and open **Help**. In Rolla 0.3.19 and older, both choices are under **Feedback** instead.

**Phone:** when you watch on your phone, video goes from your computer straight to the phone, encrypted. Rolla's server only introduces the two and never sees the video. There is no account. Each phone you pair gets its own key, kept on that phone, and you can remove a phone in Rolla on your computer. The phone app also keeps a copy of your library's list and covers on the phone, so it opens at once, and deletes it when you unpair. The app uses the camera only to scan the pairing code, and sends no pictures anywhere. The app asks before the first quiz. If you allow it, each video you play on the phone with its watch quiz on has your computer write the questions, as when you play it there: its transcript and chapter titles go to OpenAI once. You can turn this off for the phone in its Settings.

**The scanner on Android** is Google's, part of Google Play services. Neither the picture nor the code goes to Google. Google does get technical details from the scanner: your phone's make, model and Android version, which app used it, identifiers for the phone and the installed app, and how scanning went, such as its speed and errors. Google uses them to find faults and to see how the scanner is used, and lists them [on its own page](https://developers.google.com/ml-kit/android-data-disclosure). The iPhone app has a scanner of its own, which sends nothing.

While you set Rolla up, and when you open **Phone**, Rolla asks that server which app stores the phone app is in. The question says nothing about you.

To find a way between the two, the phone and the computer each ask a public server of Cloudflare or Google which network address they have, and tell it to the other through Rolla's server. Rolla keeps no log of those addresses.

To learn how often phones can't connect, the app asks if it may share how connecting went. If you allow it, the server counts how each connection turned out: whether it worked and over what kind of route, or why not, whether the computer was off, and the kinds of computer, phone and network (Wi-Fi or mobile data). It keeps only the number for each day, with no addresses, names or anything from your library. You can turn this off in the app's Settings. The counts can't be traced back to a phone, so earlier ones can't be taken out.

When your phone and computer can't connect directly, you can tap **Tell me when this network works**. The server then adds one to that day's number of phones that asked, and keeps nothing else about it.

**How long it is kept:** the server deletes the text of AI requests after 30 days, and each day you shared after 13 months. It keeps the rest, such as your credit, your account, your feedback and the questions you reported, until you ask for it to be removed.

**Who is responsible:** Arevo AS, organisation number 917 533 652, Åsdalsveien 33E, 1166 Oslo, Norway. It is Bedeho Mender's company, and makes Rolla. Cloudflare runs Rolla's server and Resend sends its emails. Rolla uses this data to give you what you asked for (free credit, your account, an answer to your feedback), because you agreed to it (the days you open Rolla, how phone connections turned out), or because it has a legitimate interest in it (stopping abuse, fixing problems and counting installs).

**How they must protect it:** OpenAI, Cloudflare and Resend work under data protection terms. They may use your personal data only to do this work for Rolla, and must keep it secure and confidential, so it gets the same or equal protection as this policy gives it. With your own OpenAI key, your own agreement with OpenAI applies.

**Your rights, questions, or something you want removed:** you can ask to see, correct, move or delete what Rolla keeps about you, or object to how it is used. Write to privacy@rolla.one. For anything that isn't private, you can also [open an issue](https://github.com/bedeho/rolla/issues) on GitHub, where everyone can read it. You can complain to your country's data protection authority too.

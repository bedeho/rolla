# Analyst benchmark

Measures what a chat answer costs, how long it takes and whether it is right, on a fixed set of
questions, so changes to models, prompts and tools are judged on numbers rather than guesses.
`npm run bench` prints how to run it. A dry run is free; a live run (`--live`) spends real money
and stops itself at `--budget` (default $2). Ask before each live run.
Set `OPENAI_API_KEY` in the shell for a live run: without it the benchmark decrypts the key saved
in Rolla, and macOS asks for your password each time.

- `questions.json`: the questions and their answer keys (format in `score.ts`). Each key's
  `basis` says where in the library its answer comes from, so it can be checked.
- `harness.ts`: runs inside Electron and asks the app's own `AnalysisService`.
- `meter.ts`: sits in front of `fetch`, records every model request's tokens and cost, enforces the
  budget, and fakes the model in dry runs.
- `prices.ts`: model prices. A model without a price cannot be benchmarked live.
- `score.ts`: the checks.
- `report.ts`: the standard results format (`RESULTS_FORMAT`, written to every run's
  `results.json`) and everything built from it: `report.md`, `report.html`, and the comparison
  page. Cost, latency (time to the answer, to its first words, and waiting on the model) and score
  come from that one format, so every report agrees.
- `library.json`: the only instructionals the snapshot keeps. Questions may refer to nothing else.

`--model gpt-5.6-terra,gpt-5.6-luna` runs each model in turn, each with its own budget, then
writes an HTML page comparing them to `comparisons/`. `npm run bench -- html [run...]` builds that
page for any runs, or for the latest live run of each model when none are named. `--questions FILE`
asks other questions, `--repeat N` asks them N times over, and `--parallel` makes the runs at once.

The keys name parts by their id in the library snapshot (`npm run bench -- snapshot`, kept in
`~/Work/Data/rolla/benchmarks`). A new snapshot keeps those ids as long as the parts are still in
the library. Questions that need frames can only use parts the snapshot found readable; the rest of
the library still answers from transcripts.

Scores are mechanical: right part and moment shown, right sources, key terms said, a still or an
annotated still when asked for, a flow chart when asked for, and admitting what is not in the
library. They do not judge whether an explanation is good or whether annotation marks land on the
right body part. Read the answers on the HTML page for that.

## Chapters made on this computer

`npm run bench -- chapters …` asks whether Rolla can write chapters for a video from its transcript
without a paid model. It costs nothing and sends nothing anywhere.

1. `chapters snapshot` copies the transcripts of every video over 20 minutes that has the store's
   chapters, and splits them by instructor into practice and test. Courses the app has no instructor
   label for are listed: check that none of their teachers is in the other half, and add them to
   `TAUGHT_BY` in `scripts/bench-chapters.mjs`.
2. `chapters run --practice` tries a change. Tune prompts and settings here only.
3. `chapters run --models a.gguf,b.gguf` scores the test videos. `--speed` also times each model.

It scores two jobs apart, because they need different things:

- **Finding where chapters start**, against the store's times. The trained splitter is a table of
  16,384 numbers learned from the practice videos: how instructors open a chapter, pauses, and
  changes of topic. A model can do the job alone, or give a second opinion on the splitter's picks.
- **Naming a chapter**, given the store's own start and end, so a wrong start does not count twice.
  The scores only compare words, and good titles often share none with the store's. Read `titles.json`.

`chapters ask` makes chapters for 12 test videos through the app's own code (`draftChapters` in
`src/shared/chapter-draft.ts`) and puts them beside the real ones in `report.md`. It is a dry run
until `--live`, which spends money: get the user's OK first. On 2026-12-23 `gpt-5.6-luna` found 78%
of the real starts within 15 seconds, 81% of its own were right (F1 80%), for $0.032. The trained
splitter scored F1 47% on the same videos.

The store's chapters are one person's choice. A start they left out counts as wrong here even when
it is a fair place for one, so no way can reach 100%.

- `chapters.ts`: the splitter, the requests, and the scoring. `tests/bench-chapters.test.ts` tests it.
- `../scripts/bench-chapters.mjs`: the snapshot, the local model, the run and its report.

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
page for any runs, or for the latest live run of each model when none are named.

The keys name parts by their id in the library snapshot (`npm run bench -- snapshot`, kept in
`~/Work/Data/rolla/benchmarks`). A new snapshot keeps those ids as long as the parts are still in
the library. Questions that need frames can only use parts the snapshot found readable; the rest of
the library still answers from transcripts.

Scores are mechanical: right part and moment shown, right sources, key terms said, a still or an
annotated still when asked for, a diagram that passes validation, and admitting what is not in the
library. They do not judge whether an explanation is good or whether annotation marks land on the
right body part. Read the answers on the HTML page for that.

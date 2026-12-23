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

## Flow charts

`npm run bench -- charts …` judges the flow charts Rolla draws beside an instructional. It asks the
Watch page's own first request ("map this instructional, then draw its main area") of the
instructionals in `charts.json`, in each one's own conversation, with the same meter and budget.

1. `charts snapshot` copies those instructionals from your library, and `charts import` adds the
   charts already saved in Rolla's chats.
2. `charts run --live --note "what changed"` makes a round (without `--live` nothing is spent). It
   uses the same chart agent as the app (`src/main/flow-chart-*.ts`), so a change there shows in the
   next round. Requests that are the same as in an earlier round are answered from that round and
   cost nothing; `--fresh` asks everything again.
   To use the key saved in another copy of Rolla, add `--key-from` and `--keychain-name`.
3. `charts page` draws every chart so far, with the app's own renderer and stills, into
   `~/Work/Data/rolla/benchmarks/charts/review`. A change to the drawing alone needs only this step.

- `charts.ts`: the saved chart format, the import, and the drawing.
- `chart-page/`: the review page, and `draw.ts`, which draws one chart as the chat does.

The review page keeps its verdicts and comments in the database of the claude.ai page it is
published to. The page holds stills from the instructionals, so keep it private.

### A round of feedback

1. Read the page's `comments` and `verdicts`. A box in the wrong place or hard to read is the
   drawing's doing (`src/renderer/src/mermaid-*.ts`). A wrong position, arrow, rule or grouping comes
   from a stage of the chart maker (`src/main/flow-chart-maker.ts`).
2. Change the general rule behind the comment. Never correct one chart by hand.
3. Chart one instructional first (`--only double-guard-pull`), then all eight, so a rule that helps
   one and hurts another shows.
4. Run `charts page`, publish `review` to the same claude.ai page, and compare each chart with the
   version before it.

### Staying in step with the app

The benchmark has no chart agent of its own. It asks the app's `AnalysisService` the request the
Watch page asks, with the app's prompts and models, and draws with the app's renderer. So it always
judges the code that is checked out, and there is nothing to copy across after a change.

Three things have to be kept up by hand:

- A new or changed stage in the chart maker needs a practice answer in `dryChartAnswer`
  (`meter.ts`). `tests/bench.test.ts` runs the chart maker on those answers. A free
  `charts run` checks the whole path.
- `chart-page/draw.ts` repeats the few steps of `mermaid-diagram.tsx` that lead to a drawing. A new
  step there belongs in both.
- The snapshot is a frozen copy of the library. Take a new one when transcripts or chapters change,
  and not in the middle of a comparison.

### Trying a change to the agent

An experiment is an edit to the app's own code that has not been adopted yet. Use a branch, or a
worktree to try two at once: rounds, kept replies and the review page are shared between them.

1. Change one thing, and name it in `--note`: that is the version's name on the review page.
2. Run it. Only requests that differ from every earlier round cost anything. A round made with
   uncommitted changes keeps them as `changes.patch` in its folder, next to the commit in
   `results.json`. To bring one back, check out that commit and `git apply` the patch.
3. Compare on the review page. The model does not answer the same way twice, so before trusting a
   small difference, make the round again with `--fresh`, which pays for every request.
4. **Keep it:** commit the change, and raise `METHOD_VERSION` in `src/main/flow-chart-service.ts` if
   charts people already have should be made again. Without that, the app goes on showing the charts
   it has saved. Making them again uses each person's own key or credit.
   **Drop it:** undo the edit. Its charts stay on the page for comparison.

The `heldOut` instructionals in `charts.json` are there to check that rules carry over to teaching
they were not tuned on. The snapshot does not copy them yet, so for now chart those in the app.

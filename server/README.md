# Rolla credits server

A small server that holds people's Rolla accounts and lets them try the AI features without an API key
of their own. Each new account gets some free credit. The server forwards its requests to OpenAI with
our key and takes the cost from that credit. When the credit runs out, people add their own key in the
app. Connecting a phone needs an account too (see [phone/README.md](../phone/README.md)).

The app works without this server: with no server address built in, or with the server down, it
uses the key people saved, and everything that does not need a model works as before.

There is no paid plan yet. The app has a "Rolla plan" button that only says it is coming. Pressing
it records the interest and emails the owner (see `ALERT_EMAIL`).

It runs as a Cloudflare Worker with a D1 (SQLite) database. It is separate from the Mac app and is
not packaged with it.

## What it does

| Address | What it does |
|---|---|
| `POST /sign-in/code` | Emails a 6-digit code to an address, whether or not it has an account. |
| `POST /sign-in/verify` | Checks the code, makes the address's account if it has none, and returns a session token. |
| `GET /handle?name=` | Whether a handle is free. |
| `POST /account/handle` | Sets or changes the account's handle. The first time, it gives the free credit. |
| `GET /account` | The email, the handle and the credit left, for the app's meter. Gives free credit someone missed to a daily limit, once there is room. |
| `POST /account/delete` | Deletes the account (see below). |
| `POST /sign-out` | Ends the session. |
| `GET /session` | Whether a session is good: the phone server asks before it lets a computer connect phones. Also gives it a name for the account, which says nothing of whose it is, and the session's hash. |
| `GET /phone-session` | The same for a phone that signed in, which may come before the account has a handle. |
| `POST /session/end` | Ends another session of the same account, named by its hash: a phone that was removed on the computer. |
| `POST /session/ended` | Which of these sessions, named by their hashes, are no longer good for the account, so that a computer lets go of phones that signed out. |
| `GET /health` | Says the server is up, and which deploy is answering. |
| `POST /plan/interest` | Records that someone wants the paid plan, and alerts the owner. |
| `POST /feedback` | Saves feedback written in the app and emails it to the owner, with replies going to the sender's email if they gave one. Needs no session; limited by `FEEDBACK_PER_IP_PER_DAY`. |
| `POST /v1/responses` | OpenAI's Responses API, paid from the account's credit. Streaming works. |
| `GET /v1/models` | The model Rolla credit uses, in OpenAI's format. |
| `GET /download/<file>` | The website's download buttons: counts the click and sends the browser on to that file on GitHub. |
| `POST /usage` | Records that Rolla was opened today, from people who chose to share that. |
| `POST /usage/stop` | Deletes every day someone shared, when they stop. |
| `GET /ours` | The page where the owner says an account is their own, opened from the links in the owner's emails. |
| `POST /start` | Always refused: Rolla 0.3.17 and older start here, and are told to update. |

Feedback is kept in the `feedback` table even when the email cannot be sent.

`/v1/responses` and `/v1/models` look like OpenAI's own, and every error uses OpenAI's shape. The
app points its OpenAI clients at this server and sends the session token as a bearer token.

## Accounts

An account is an email address and a handle. Signing up and signing in are the same thing: the app asks
for an address, the server emails it a code, and the code opens the address's account, which is made the
first time. There are no passwords and no other way in.

- **The handle** is 3 to 20 letters, numbers or underscores, unique whatever its case
  ([src/handles.ts](src/handles.ts)). Names that would pass for Rolla itself are never free. An account
  without a handle is not finished: it has no credit, and every request that needs one is refused with
  HTTP 403 (`handle_required`).
- **Each computer and each phone has its own session**, so one account works on several at once. A session not used for
  `SESSION_IDLE_DAYS` ends.
- **Codes** are 6 digits, stored only as hashes, work once for `EMAIL_CODE_MINUTES`, and allow
  `EMAIL_CODE_ATTEMPTS` wrong tries. Asking for a new code cancels the old one.
  `EMAIL_CODES_PER_ADDRESS_PER_HOUR`, `EMAIL_CODES_PER_IP_PER_HOUR`, `EMAIL_CODES_PER_IP_PER_DAY` and
  `EMAIL_CODES_PER_DAY` limit how many are sent. The last one is also the most people who can sign up
  in a day. They are deleted after a day, and with them the address of anyone who never typed the
  code. So is an account nobody gave a handle.
- **Codes are emailed through Resend** with `RESEND_API_KEY` and `EMAIL_FROM`. Without those, they
  are only written to the log, which is handy locally but means no one can sign in on a live server.
- **Deleting an account** (`deleteAccount` in [src/accounts.ts](src/accounts.ts)) removes its address,
  handle, sessions, plan request and the text of its requests. The row stays without them, for what its
  requests cost. So does a hash of the address, made with `IP_HASH_SECRET`, which says only that it has
  had its free credit: signing up again with it works, and gives none.

Before this, an account belonged to a computer, named by a hash the app sent. Those accounts are closed:
their rows stay for what they cost, and nothing opens them (`migrations/0007_accounts_by_email.sql`).

To list everyone who has signed up, for billing or to write to them:

```bash
npx wrangler d1 execute rolla-credits --remote --command "SELECT handle, email, created_at, credit_micros FROM accounts WHERE email IS NOT NULL"
```

## How credit works

- A new account gets `FREE_CREDIT_USD` of model cost with its handle, unless one of the limits below was
  reached that day. Then the account's `freeCreditWait` says why (`daily-budget` or `network-limit`) and when
  there will be room (`at`, ms since the epoch: when enough of the last 24 hours' grants are older
  than that). The app shows the person when to expect it and asks `GET /account` again then, which
  gives the credit and answers `freeCreditGiven: true` that once.
- Each request is charged what OpenAI's token count costs at `MODEL_PRICES_USD_PER_MTOK`, plus
  `MARKUP_PERCENT`.
- When less than `MIN_BALANCE_USD` is left, requests are refused with HTTP 402
  (`credits_exhausted`). The last request before that may take the balance slightly below zero.
- The app shows a meter of the credit left and warns at `LOW_CREDIT_PERCENT`.
- Every change to a balance is a row in `ledger`, and every charged request a row in `usage`, which
  records both the real cost and what was charged.
- Credit pays only for the app's own requests (`ONLY_APP_REQUESTS`): a system prompt that begins
  as one of the app's, only the app's function tools, and only the kinds of input item the app
  sends, all listed in `src/shared/credit-requests.ts`. Anything else is refused with HTTP 400
  (`not_a_rolla_request`) and logged with the reason, before it costs anything. A new prompt opening
  or tool goes in that file, and works on credit once it reaches main and the server redeploys.
  The prompts are in the app for anyone to read, so this stops casual use of the server as an
  OpenAI endpoint, not someone determined to copy the app's requests.
- Every request carries the account's id to OpenAI as `safety_identifier`, so that abuse OpenAI
  detects is held against that account rather than the server's whole OpenAI organization.

## The request log

Every `POST /v1/responses` from a signed-in account leaves one row in `requests`, whether it was
answered, refused here, refused by OpenAI or cut off. A row says, without looking anywhere else,
what the request cost and why:

- **How it ended:** `outcome` (the values are listed in `migrations/0005_request_log.sql`), the
  HTTP status the app got, OpenAI's error code and message, why a reply was incomplete, and
  whether the app hung up early.
- **What ran:** the model and effort the app asked for and the ones the server used, the output
  limit, the other request fields as sent to OpenAI (`params_json`), the request's size, and how
  many input items, tools and images it had.
- **Which prompt:** `prompt_hash` and `tools_hash` name the system prompt and the tool definitions
  in the `prompts` table, where each distinct text is kept once with a count of its uses.
- **What it cost:** input, cached, output and thinking tokens, whether they were OpenAI's count or
  an estimate, the cost, what the account was charged, and the prices and markup used
  (`price_json`, `markup_percent`). `usage.request_id` points back at the row.
- **How long it took:** until OpenAI began to answer (`upstream_ms`), until the first piece of a
  streamed reply (`first_output_ms`), and until it was settled (`total_ms`).
- **What was said:** the input without the system prompt and without image data (`request_text`)
  and the reply's output (`response_text`), each cut at `REQUEST_CONTENT_MAX_CHARS`. Both are
  emptied after `REQUEST_CONTENT_DAYS`, and prompts no request has used since are removed. Set
  `REQUEST_CONTENT_DAYS` to 0 to keep no text at all. Requests for chapters carry a video's whole
  transcript, so their text is never kept (`CREDIT_UNLOGGED_OPENINGS` in
  `src/shared/credit-requests.ts`). The app's AI access dialog tells people how
  long this text is kept: change the two together.

A request that never reported back (the server was stopped) is marked `unsettled = 1` and stays
charged its `reserve_micros`. A row left at `running` with no hold was lost before it could be
charged.

Once a day, at 06:00 UTC, a cron trigger emails the owner the last 24 hours: spend, requests by
outcome, failures by error code, latency, cost by system prompt, the accounts and requests that
cost the most, and the free credit given and still unused. No email is sent on a day without
requests. The same job removes old request text and sign-in codes.

The server also prints one line of JSON per finished request, without its text, and Cloudflare
keeps what the server prints (`[observability]` in `wrangler.toml`): search it in the dashboard
under the Worker's Logs.

With the `SENTRY_DSN` GitHub secret set, errors also go to Sentry as they happen: errors nothing
caught, and every line printed with `console.error` (each starts with its part of the server, such
as `[proxy]` or `[sign-in]`). Each report is tagged `worker: credits` and names the deploy's version
as its release. It never carries a request's headers (they hold the account's token), its body or
query string, or the address it came from. Set up alerts for new issues in Sentry itself.

To look things up, run SQL against the live database:

```bash
npx wrangler d1 execute rolla-credits --remote --command "SELECT date(created_at / 1000, 'unixepoch') AS day, outcome, COUNT(*) AS requests, SUM(cost_micros) / 1e6 AS usd FROM requests GROUP BY day, outcome ORDER BY day DESC"
```

```bash
npx wrangler d1 execute rolla-credits --remote --command "SELECT id, account_id, outcome, error_code, input_tokens, output_tokens, cost_micros, total_ms, request_text, response_text FROM requests ORDER BY cost_micros DESC LIMIT 10"
```

```bash
npx wrangler d1 execute rolla-credits --remote --command "SELECT p.hash, p.uses, COUNT(*) AS requests, SUM(r.cost_micros) / 1e6 AS usd, substr(p.text, 1, 200) AS prompt FROM requests r JOIN prompts p ON p.hash = r.prompt_hash GROUP BY p.hash ORDER BY usd DESC"
```

### Counting downloads, sign-ups and returning users

Every Monday the same job emails the owner last week's numbers, each beside the week before
([src/counts.ts](src/counts.ts)):

- **Downloads:** clicks on the website's download buttons, by kind of installer. Only the number for
  each day is kept (`downloads`). Browsers alone are counted: not crawlers, scripts, or a download
  picking up where it stopped. Downloads straight from GitHub, such as CI's, don't come through here.
- **New sign-ups:** accounts that got as far as a handle, less the owner's own (`accounts.ours`). People who
  use Rolla without an account are not in it: the downloads are the only sign of them. Test copies of the
  app never use the live server (`isTestCopy` in [src/main/rolla-credit.ts](../src/main/rolla-credit.ts)).
- **People who keep using it:** computers that share which days they open Rolla (`shared_days`), and
  how many of them opened it on more than one day. The app asks first, and shares nothing without a
  yes, so this is a part of everyone, not everyone.

To leave an account out, open the link beside it in the email about a new sign-up or in Monday's
email. The link holds a key made with `IP_HASH_SECRET`, so changing that secret ends older links.

### What limits the cost of free credit

- Each email address gets free credit once. A "+something" in it, and the dots of a Gmail address, don't make
  it another one (`creditEmailHash` in [src/accounts.ts](src/accounts.ts)).
- `FREE_CREDIT_PER_IP_PER_DAY`: new accounts from one network address that get credit, per day.
- `FREE_CREDIT_DAILY_BUDGET_USD`: the most free credit handed out in any 24 hours, across everyone.
  The worst a day of abuse can cost is this amount. When it is reached, the owner gets one email
  that day.
- `MAX_CONCURRENT_REQUESTS` and `MAX_OUTPUT_TOKENS` bound how far one request can overshoot.

Someone with several inboxes can still sign up with each. The per-network and daily limits are what stop
that from costing much.

## Settings

Every number is an environment variable in `[vars]` in `wrangler.toml`, with a comment explaining
it. There are no defaults in code: the server refuses requests and logs which variable is wrong if
one is missing or malformed. To change one, edit `wrangler.toml` and push the change to `main`.

`CREDIT_MODEL` sets the model and effort credit requests run with, except those below. The server writes them
into each request over whatever the app sent (`model` and `reasoning.effort`), so they are not
part of the API: a modified app cannot choose a dearer model or more thinking, and the app shows no
model or effort choice while credit pays. It ships with the cheapest model, Luna, at medium effort.

`CREDIT_CHAT_MODEL` is the same for the chat, which ships with Terra 6.1 at medium effort: Luna got
many answers wrong. A question costs about $0.015 to $0.018, so the credit covers about 60.

`CREDIT_CHART_MODEL` is the same for the flow chart of an instructional, which ships with Sol at
medium effort: cheaper models miss much of what is taught. One chart costs about $0.55 to $0.80, so
most of the $1.00 of free credit. The server knows both kinds of request by how their system prompts
begin.

`MODEL_PRICES_USD_PER_MTOK` holds what those models cost; each needs a price there. The prices are
OpenAI's as published in December 2026. **Check them against OpenAI's pricing page before going
live**, and update them whenever OpenAI changes a price.

## Set up

You need a Cloudflare account, an OpenAI API key, and a Resend
account to email sign-in codes and alerts. Run the commands in this folder.

1. Create the database, and put the id it prints into `wrangler.toml`:

   ```bash
   npx wrangler d1 create rolla-credits
   ```

2. The tables are created by the first deploy, which applies the migrations in `migrations/`.

3. Add the secrets on GitHub (Settings > Environments > server > Environment secrets). GitHub is
   the only place they are kept: each deploy sets them on the Worker, so never use
   `wrangler secret put`. All seven are required: a deploy stops if one is missing.

   | Name | Value |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | A Cloudflare API token that may edit Workers Scripts and D1 on the account. |
   | `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account's id. |
   | `OPENAI_API_KEY` | The OpenAI key that pays for everyone's requests. Give its OpenAI project a monthly budget limit too. |
   | `IP_HASH_SECRET` | Any long random text. Don't change it: the limits per network start over, and every address that has had its free credit could delete its account and have it again. |
   | `ALERT_EMAIL` | Where alerts go: your own address. |
   | `EMAIL_FROM` | The sender of sign-in codes and alerts, such as `Rolla <hello@yourdomain.com>`, on a domain verified in Resend. |
   | `RESEND_API_KEY` | Resend's API key. |
   | `SENTRY_DSN` | Optional. A Sentry project's DSN (platform: Cloudflare Workers), for error reports from this server and the phone viewer. |

4. Deploy by pushing to `main`, or by running the Server workflow from the Actions tab
   ([.github/workflows/server.yml](../.github/workflows/server.yml)). A change under `server/`
   that reaches `main` runs the server's tests, applies new migrations, deploys the Worker with
   its secrets, and then [checks the live server](#the-check-after-a-deploy). A deploy stops before
   changing anything if a secret is missing. To change a secret, edit it on GitHub and run the
   workflow.

5. Put the address it prints into `SERVER_URL` in `wrangler.toml` (until then, the check at the end of
   a deploy fails, because it asks the address that is there), into the website's download links
   (`DOWNLOADS` in [site/main.js](../site/main.js)), and into the app (see "Rolla credit" in [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md#configuration)).

## The check after a deploy

Each deploy ends by using the live server the way someone new to Rolla does
([scripts/check-server.mjs](../scripts/check-server.mjs)). It waits until the version just deployed is
the one that answers `GET /health`, signs in with an emailed code, asks each of the three models one tiny
question, and sees that the answers were charged for.

- **It has an account of its own.** The first check takes the free credit once, like anyone who signs up,
  so you get the usual email: open its link to leave the check out of the count. Every later
  check uses the same account, and about a twentieth of a cent of its credit.
- **Nobody reads the code.** It goes to `CHECK_EMAIL`, one of Resend's addresses for tests. For that address
  alone the server makes its codes from `IP_HASH_SECRET` and the deployed version, so the check, which has
  both, can work out the one just sent.
- **A limit of the day is a warning.** If the day's free credit or emails have run out, the check says
  what it could not try, and passes.
- **A failure undoes nothing.** The new version stays live: put the problem right on `main`, or revert
  the change. The run says what is wrong.

## Run it locally

Copy `server/.dev.vars.example` to `server/.dev.vars` (git-ignored) and fill in the secrets. Only
`OPENAI_API_KEY` and `IP_HASH_SECRET` are needed locally: without the Resend settings, sign-in codes
and alerts are printed in the terminal. Every secret and setting, with its valid values, is in
[docs/CONFIGURATION.md](../docs/CONFIGURATION.md#credits-server).

```bash
npx wrangler d1 migrations apply rolla-credits --local
```

```bash
npx wrangler dev
```

To try it without spending money, set `OPENAI_BASE_URL` in `.dev.vars` to a stand-in server.

## Tests

The tests run the server's real SQL on an in-memory SQLite database, with OpenAI and email replaced,
and with the settings from `wrangler.toml`. From the repository root:

```bash
npm test -- tests/server
```

## Known limits

- **A request the app hangs up on is still charged in full.** OpenAI reports token counts in the
  last event of a stream. If the app disconnects before that, the server keeps reading the reply
  for `DISCONNECT_WAIT_SECONDS` to get that count. A reply still running then is stopped and
  charged the most it could have cost: the request's size as input and its whole output limit,
  marked `estimated` in `usage`. A request that is never charged at all (the server was stopped)
  is charged the same amount once its hold expires (`REQUEST_HOLD_SECONDS`), the next time the
  account asks. So someone who presses Stop on a long answer can pay more than the answer cost.
- **Replies are stored by OpenAI.** The app's SDK refers to the items of earlier steps of an answer
  by id, which needs OpenAI's default of keeping replies (`store`). The server leaves that as it
  is, and refuses `previous_response_id`, `conversation`, `prompt`, and files or images given by
  id or address.
- **No admin page.** Accounts and credit are changed with SQL (`npx wrangler d1 execute`).
- **An account keeps its email address.** There is no way to change it, or to merge two accounts.
- **Built-in OpenAI tools and background requests are refused**, because they are not billed by
  tokens alone. Rolla uses only function tools.
- **Nothing checks what people ask the models.**
- **The counts can be made up.** Someone could send false downloads or shared days. Keeping addresses
  would stop that, and the privacy policy says none are kept with them. `SHARED_USE_PER_DAY` only
  bounds how much of the database they can fill.
- **The request log knows the app only by its `User-Agent`.** The app sends no version or feature
  name with a request, so which feature asked is read from the system prompt's hash.
- **Requests refused before sign-in are not in the request log** (a missing or revoked session).

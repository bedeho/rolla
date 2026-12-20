# Rolla credits server

A small server that lets people try Rolla's AI features without an API key of their own. Each new
Mac gets some free credit. The server forwards its requests to OpenAI or Anthropic with our key and
takes the cost from that credit. When the credit runs out, people add their own key in the app.

The app works without this server: with no server address built in, or with the server down, it
uses the keys people saved, and everything that does not need a model works as before.

There is no paid plan yet. The app has a "Rolla plan" button that only says it is coming. Pressing
it records the interest and emails the owner (see `ALERT_EMAIL`).

It runs as a Cloudflare Worker with a D1 (SQLite) database. It is separate from the Mac app and is
not packaged with it.

## What it does

| Address | What it does |
|---|---|
| `POST /start` | Starts a session for a Mac, creating its account and free credit the first time. |
| `GET /account` | The credit left, for the app's meter, and the email the account is linked to. |
| `POST /sign-in/code` | Emails a 6-digit sign-in code to an address. Works with or without a session. |
| `POST /sign-in/verify` | Checks the code and signs the Mac in (see below). Returns a new session token. |
| `POST /sign-out` | Ends the session. |
| `POST /plan/interest` | Records that someone wants the paid plan, with an optional email, and alerts the owner. |
| `POST /feedback` | Saves feedback written in the app and emails it to the owner, with replies going to the sender's email if they gave one. Needs no session; limited by `FEEDBACK_PER_IP_PER_DAY`. |
| `POST /v1/responses` | OpenAI's Responses API, paid from the account's credit. Streaming works. |
| `POST /v1/messages` | Anthropic's Messages API, for Claude, paid from the same credit. Streaming works. Only while `ANTHROPIC_API_KEY` is set. |
| `GET /v1/models` | The models Rolla credit may use, in OpenAI's format. |
| `GET /catalog/v1` | When the latest store catalogue was compiled, its size and SHA-256. Needs no session. |
| `GET /catalog/v1/store-catalog.sqlite` | That catalogue. Needs no session. |
| `PUT /catalog/v1/store-catalog.sqlite` | Uploads a newer catalogue. Needs `CATALOG_PUBLISH_TOKEN`. |

Feedback is kept in the `feedback` table even when the email cannot be sent.

`/v1/responses` and `/v1/models` look like OpenAI's own, and their errors use OpenAI's shape.
`/v1/messages` looks like Anthropic's own, and its errors use Anthropic's shape. The app points its
OpenAI and Anthropic clients at this server and sends the session token as a bearer token. Each
model is served only by its own provider's address.

There is no sign-up. The app sends a hash that identifies the Mac it runs on, so a reinstall finds
the same account and does not get new credit. Starting again ends the old session.

## Signing in with email

People can sign in with an email address and a one-time code, from the AI access dialog in the app.
Signing in is optional for free credit. It exists so that a balance and a future paid plan follow
the person from Mac to Mac, so the account can't be taken over by someone who learns the Mac's
hash, and so the owner has a verified address for billing and support.

- **The first address verified on a Mac** is linked to that Mac's account, which keeps its credit.
- **Signing in on another Mac with an address that is already linked** moves that Mac onto the
  linked account. Its own account, and its free credit, stay untouched for if it signs out.
- **Once an account is linked, `POST /start` refuses it** (HTTP 403, `sign_in_required`): the device
  hash alone no longer opens it, so a Mac that signs out must sign in again to use it.
- **Codes** are 6 digits, stored only as hashes, work once for `EMAIL_CODE_MINUTES`, and allow
  `EMAIL_CODE_ATTEMPTS` wrong tries. Asking for a new code cancels the old one.
  `EMAIL_CODES_PER_ADDRESS_PER_HOUR` and `EMAIL_CODES_PER_IP_PER_HOUR` limit how many are sent.
- **Codes are emailed through Resend** with `RESEND_API_KEY` and `EMAIL_FROM`. Without those, they
  are only written to the log, which is handy locally but means no one can sign in on a live server.

To list everyone signed in, for billing or to write to them:

```bash
npx wrangler d1 execute rolla-credits --remote --command "SELECT email, created_at, credit_micros FROM accounts WHERE email IS NOT NULL"
```

A plan request from a signed-in account uses its verified address when the person gives none.

## Store catalogue

The app ships a catalogue of the instructionals on sale in the stores, for the chat to suggest from.
So that installed apps learn about new instructionals between releases, the server also offers the
latest one. We compile it on our own machine and upload it with
`npm run catalog -- --publish` (see [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md)). The server only
stores and serves the file, in the R2 bucket `CATALOG`; neither it nor the app ever contacts a store.

- **Each file format has its own address** (`/catalog/v1`, `/catalog/v2`, …), so an older app keeps
  getting the last catalogue it can read.
- **The app checks cheaply.** `GET /catalog/v1` is a small JSON answer with an `ETag`; the app sends it
  back as `If-None-Match` and gets `304` until something changes. It downloads the file only when it
  is newer than the copy it has, and checks its size and SHA-256 before using it.
- **Uploads must be newer.** An upload compiled no later than the stored one is refused with `409`
  (`not_newer`) unless it sends `X-Catalog-Replace: yes` (`--replace`).
- **Without the bucket binding**, `/catalog/` answers `503` and the app keeps its shipped catalogue.

## How credit works

- A new Mac gets `FREE_CREDIT_USD` of model cost, unless one of the limits below was reached that
  day. In that case it gets the credit the next time it starts once the limit allows.
- Each request is charged what the provider's token count costs at `MODEL_PRICES_USD_PER_MTOK`,
  plus `MARKUP_PERCENT`. Claude's cache writes and long prompts are priced as Anthropic prices them.
- When less than `MIN_BALANCE_USD` is left, requests are refused with HTTP 402
  (`credits_exhausted`). The last request before that may take the balance slightly below zero.
- The app shows a meter of the credit left and warns at `LOW_CREDIT_PERCENT`.
- Every change to a balance is a row in `ledger`, and every request a row in `usage`, which records
  both the real cost and what was charged.

### What limits the cost of free credit

- `FREE_CREDIT_PER_IP_PER_DAY`: new Macs from one network address that get credit, per day.
- `FREE_CREDIT_DAILY_BUDGET_USD`: the most free credit handed out in any 24 hours, across everyone.
  The worst a day of abuse can cost is this amount. When it is reached, the owner gets one email
  that day.
- `MAX_CONCURRENT_REQUESTS` and `MAX_OUTPUT_TOKENS` bound how far one request can overshoot.

The Mac hash comes from the app, so someone determined can fake new Macs. The per-address and
daily limits are what stop that from costing much.

## Settings

Every number is an environment variable in `[vars]` in `wrangler.toml`, with a comment explaining
it. There are no defaults in code: the server refuses requests and logs which variable is wrong if
one is missing or malformed. To change one, edit `wrangler.toml` and run `npx wrangler deploy`.

`CREDIT_MODELS` sets the model and effort every credit request runs with, one pair for each
provider. The server writes them into each request over whatever the app sent (OpenAI's `model`
and `reasoning.effort`, Anthropic's `model` and `output_config.effort`), so they are not part of
the API: a modified app cannot choose a dearer model or more thinking, and the app shows no model
or effort choice while credit pays. The address decides the provider: `/v1/responses` runs on the
OpenAI model, `/v1/messages` on the Claude one. It ships with the cheapest model of each provider,
Luna and Claude Haiku, at medium effort, so the credit covers the most questions.

`MODEL_PRICES_USD_PER_MTOK` holds what those models cost; every model in `CREDIT_MODELS` needs a
price there. Its prices are the providers' as published in December 2026. **Check them against
OpenAI's and Anthropic's pricing pages before going live**, and update them whenever a provider
changes a price.

## Set up

You need a Cloudflare account, an OpenAI API key, optionally an Anthropic API key, and a Resend
account to email sign-in codes and alerts. Run the commands in this folder.

1. Create the database, and put the id it prints into `wrangler.toml`:

   ```bash
   npx wrangler d1 create rolla-credits
   ```

2. Create the tables:

   ```bash
   npx wrangler d1 migrations apply rolla-credits --remote
   ```

3. Create the bucket for the store catalogue:

   ```bash
   npx wrangler r2 bucket create rolla-catalog
   ```

4. Set the secrets, one command each (`npx wrangler secret put NAME`):

   | Name | Value |
   |---|---|
   | `OPENAI_API_KEY` | The OpenAI key that pays for everyone's requests. Give its OpenAI project a monthly budget limit too. |
   | `ANTHROPIC_API_KEY` | Optional. The Anthropic key that pays for everyone's Claude requests. Without it, free credit pays for OpenAI only. Give its workspace a monthly spend limit too. |
   | `IP_HASH_SECRET` | Any long random text. |
   | `ALERT_EMAIL` | Where alerts go: your own address. |
   | `EMAIL_FROM` | The sender of sign-in codes and alerts, such as `Rolla <hello@yourdomain.com>`, on a domain verified in Resend. |
   | `RESEND_API_KEY` | Resend's API key. Without it, sign-in codes and alerts are only written to the log. |
   | `CATALOG_PUBLISH_TOKEN` | Any long random text. `npm run catalog -- --publish` sends it as `ROLLA_CATALOG_TOKEN`. |

5. Deploy:

   ```bash
   npx wrangler deploy
   ```

6. Put the address it prints into the app (see "Rolla credit" in [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md#configuration)).

## Run it locally

Put the secrets in `server/.dev.vars` (git-ignored), one `NAME="value"` per line. Without the
Resend settings, sign-in codes and alerts are printed in the terminal.

```bash
npx wrangler d1 migrations apply rolla-credits --local
```

```bash
npx wrangler dev
```

To try it without spending money, set `OPENAI_BASE_URL` and `ANTHROPIC_BASE_URL` in `.dev.vars` to a
stand-in server.

## Tests

The tests run the server's real SQL on an in-memory SQLite database, with OpenAI, Anthropic and email
replaced, and with the settings from `wrangler.toml`. From the repository root:

```bash
npm test -- tests/server
```

## Known limits

- **Dropped connections are charged by estimate.** OpenAI reports token counts in the last event of
  a stream, and Anthropic its output count there. If the app disconnects before that, the request is charged from the request size and the
  text sent so far, and marked `estimated` in `usage`. Hidden reasoning tokens are not in that estimate.
- **No admin page.** Accounts and credit are changed with SQL (`npx wrangler d1 execute`).
- **An account has one email address.** Verifying a new address on a signed-in Mac replaces it.
  There is no way to merge two linked accounts.
- **Built-in OpenAI tools and background requests are refused**, because they are not billed by
  tokens alone. Rolla uses only function tools.
- **Anthropic's own tools, betas, fast mode, priority tier, regional inference and server-side
  fallbacks are refused** for the same reason. Fallbacks could answer with a model priced
  differently; the app sends none for Haiku, the Claude model on credit.
- **Nothing checks what people ask the models.**

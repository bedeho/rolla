# Configuring Rolla

Every environment variable, secret and setting that Rolla's three parts read: the desktop app, the
credits server ([server/](../server/README.md)) and the phone viewer ([phone/](../phone/README.md)).
For each one: where it is set, whether it is required, and which values are valid.

Someone who only uses the app sets none of these. Running Rolla from source needs none either:
`npm run setup` and `npm run dev` work with nothing set.

## Where settings are kept

| Part | Kind | Where it is set | Example file |
| --- | --- | --- | --- |
| Desktop app | Built into the app (`MAIN_VITE_…`) | The environment or `.env` at the repository root, read by `npm run build` and `npm run dist` | [.env.example](../.env.example) |
| Desktop app | Read when the app starts | The environment of the command that starts it | |
| Credits server | Secrets | GitHub secrets for the deployed server; `server/.dev.vars` for `wrangler dev` | [server/.dev.vars.example](../server/.dev.vars.example) |
| Credits server | Settings | `[vars]` in [server/wrangler.toml](../server/wrangler.toml) | |
| Phone viewer | Secret | `wrangler secret put` for the deployed Worker; `phone/.dev.vars` for `wrangler dev` | [phone/.dev.vars.example](../phone/.dev.vars.example) |
| Phone viewer | Settings | `[vars]` in [phone/wrangler.toml](../phone/wrangler.toml) | |
| Releases and deploys | Secrets and variables | GitHub (see [GitHub](#github)) | |

`.env`, `.dev.vars` and every `.env.*` file except `.env.example` are git-ignored. Never commit a
real value.

## Desktop app

### Built into the app

Read by `npm run build` and `npm run dist`, from the environment or from `.env`. The value becomes
part of the app, so changing it needs a new build. All are optional.

| Variable | Valid values | Without it |
| --- | --- | --- |
| `MAIN_VITE_ROLLA_CREDITS_URL` | The `https://` address of a deployed credits server, without a path | The app offers no Rolla credit and needs an API key |
| `MAIN_VITE_ROLLA_PHONE_URL` | The `https://` address of the deployed phone viewer, without a path | The app has no Phone button |
| `MAIN_VITE_SENTRY_DSN` | The DSN of a Sentry project (platform: Electron) | The app sends no crash reports |

Source maps for crash reports. Set all three or none, in the environment only (not `.env`). With
them, a production build uploads its source maps to Sentry and leaves them out of the app. Without
them, stack traces in crash reports point into minified code.

| Variable | Valid values |
| --- | --- |
| `SENTRY_AUTH_TOKEN` | A Sentry auth token that may upload releases |
| `SENTRY_ORG` | The Sentry organisation's slug |
| `SENTRY_PROJECT` | The Sentry project's slug |

### Read when the app starts

Set in the environment of `npm run dev` or of the app itself. All are optional.

| Variable | Valid values | Effect | Default |
| --- | --- | --- | --- |
| `ROLLA_CREDITS_URL` | The address of a credits server, such as `http://127.0.0.1:8787`, or `off` | Uses that server. Wins over `MAIN_VITE_ROLLA_CREDITS_URL`. `off` uses none, even when one is built in | The built-in address, if any. None for a test copy: one run from source, in CI (`CI` is set), or with `ROLLA_USER_DATA_DIR`. So tests make no accounts on the live server |
| `ROLLA_PHONE_URL` | The address of a phone viewer | Uses that viewer. Wins over `MAIN_VITE_ROLLA_PHONE_URL` | The built-in address, if any |
| `ROLLA_USER_DATA_DIR` | A folder path | Keeps the library database, settings and saved keys there, to try something without touching your own library. The app then offers Rolla credit only from a server set with `ROLLA_CREDITS_URL` | The operating system's folder for Rolla |
| `ROLLA_HIDE_WINDOW` | `1` | Keeps the window off the screen, silent, and on macOS out of the Dock, for a script that drives the app and takes pictures of its page. Only in a test copy: one run from source, in CI, or with `ROLLA_USER_DATA_DIR`. `npm run smoke` and `npm run smoke:app` set it, except in CI | The window opens |
| `ROLLA_CRASH_REPORTS_IN_DEV` | `1` | Sends crash reports from an app run from source. Needs a DSN built in | Off: only packaged apps send reports |
| `ROLLA_CRASH_REPORTS_OFF` | `1` | Sends no crash reports, whatever is ticked in Rolla's menu. The release workflow sets it for the apps it launches to test them | Reports follow the setting |
| `ROLLA_DISABLE_UPDATES` | Any non-empty value | The app never checks for updates | Updates are on in an app that was [packaged with them](#packaging-and-signing) |
| `ROLLA_UPDATE_URL` | The address of a folder of update files | The app looks for updates there instead of on GitHub, if it was packaged with updates. For testing them ([scripts/update-test.mjs](../scripts/update-test.mjs)) | GitHub releases |
| `ROLLA_STORE_CATALOG` | The path of a store catalogue `.sqlite` file | Uses that catalogue | The one shipped in the app |
| `WHISPER_CPP_BIN` | The path of a whisper.cpp `main` or `whisper-cli` binary | Transcribes with that binary. `npm run setup` then builds none | The one `npm run setup` built |
| `WHISPER_CPP_MODEL` | The path of a ggml model file | Transcribes with that model. `npm run setup` then downloads none | The one in the app, or in `resources/whisper/` from `npm run setup` |
| `WHISPER_CPP_ROOT` | A folder containing `source/` and `models/` | Looks for the binary and the model there | `resources/whisper/` |
| `ROLLA_YTDLP_BIN` | The path of a yt-dlp program | Downloads YouTube videos with that program | The one in the app, or `resources/yt-dlp/` from `npm run setup` |

The app sets one more by itself. Do not set it: `ROLLA_CRASH_REPORTS` tells its helper processes that
crash reports are on.

### Packaging and signing

Read by `npm run dist` ([scripts/dist.mjs](../scripts/dist.mjs)). All are optional: without the
signing variables, a Mac build is ad-hoc signed and tells people about updates instead of installing
them, and a Windows build is unsigned. The app's name and id are in
[app.config.json](../app.config.json) ([YOUR_OWN_VERSION.md](YOUR_OWN_VERSION.md)).

| Variable | Valid values | Effect |
| --- | --- | --- |
| `ROLLA_UPDATE_REPOSITORY` | A GitHub repository, as `owner/name` | The app updates itself from that repository's releases. Default: none, and the app never updates itself, so that a version you changed isn't replaced by another. The release workflow sets it to the repository it runs in |
| `ROLLA_VERSION` | A version such as `1.4.0` | Packages under that version. Default: the version in `package.json` |
| `ROLLA_DIST_DIR` | A folder path | Writes the installers there. Default: `dist/` |

macOS signing. Use `CSC_NAME`, or `CSC_LINK` and `CSC_KEY_PASSWORD`.

| Variable | Valid values |
| --- | --- |
| `CSC_NAME` | The name on your "Developer ID Application" certificate, which the keychain must hold |
| `CSC_LINK` | The "Developer ID Application" certificate's `.p12`, as base64 or a file path |
| `CSC_KEY_PASSWORD` | The password of that `.p12` |

macOS notarization. Use the first three, or the last three.

| Variable | Valid values |
| --- | --- |
| `APPLE_API_KEY` | The path of an App Store Connect API key file (`AuthKey_….p8`) |
| `APPLE_API_KEY_ID` | That key's id |
| `APPLE_API_ISSUER` | That key's issuer id |
| `APPLE_ID` | An Apple ID's email address |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password of that Apple ID |
| `APPLE_TEAM_ID` | The Apple developer team's id |

Windows signing. Use all seven Azure variables to sign with Azure Artifact Signing, or `CSC_LINK`
and `CSC_KEY_PASSWORD` for a certificate file.

| Variable | Valid values |
| --- | --- |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | The Azure app registration that may sign |
| `ROLLA_AZURE_ENDPOINT` | The signing account's endpoint address |
| `ROLLA_AZURE_ACCOUNT` | The signing account's name |
| `ROLLA_AZURE_PROFILE` | The certificate profile's name |
| `ROLLA_AZURE_PUBLISHER` | The publisher name on the certificate |

Windows only, for building ffmpeg ([scripts/build-ffmpeg.mjs](../scripts/build-ffmpeg.mjs)):

| Variable | Valid values | Default |
| --- | --- | --- |
| `MSYS2_ROOT` | The folder MSYS2 is installed in | `C:\msys64` |
| `MSYS2_BASH` | The path of MSYS2's `bash.exe`. Wins over `MSYS2_ROOT` | `usr\bin\bash.exe` under `MSYS2_ROOT` |

### Scripts and tests

All are optional.

| Variable | Read by | Valid values | Default |
| --- | --- | --- | --- |
| `SMOKE_LIBRARY` | `npm run smoke` | A folder to import, relative to the repository root | None: the app is only launched |
| `SMOKE_TIMEOUT_MS` | `npm run smoke` | Milliseconds | `60000`, or `600000` with `SMOKE_LIBRARY` |
| `SMOKE_SCREENSHOT` | `npm run smoke` | The path of a PNG file to write | No screenshot |
| `CHECK_SERVER_URL` | `npm run server:check` | The address of a credits server, such as one that `wrangler dev` runs | `SERVER_URL` in `server/wrangler.toml`: the live server |
| `SCREENSHOT_WAIT_MS` | `scripts/screenshot-window.mjs` | Milliseconds to wait before the screenshot | `15000` |
| `ROLLA_BENCH_DIR` | `npm run bench` | A folder for benchmark data and results | `~/Work/Data/rolla/benchmarks` |
| `ROLLA_DISCORD_ICON_OUT` | `npm run brand` | The path of a PNG file to write the Discord icon to | The icon is not written |
| `NO_COLOR` | Every script | Any non-empty value | Coloured output in a terminal |

## Credits server

### Secrets

For the deployed server these are GitHub secrets, and each deploy sets them on the Worker
([.github/workflows/server.yml](../.github/workflows/server.yml)). A deploy stops before changing
anything unless all five are set on GitHub. Never set one with `wrangler secret put`: the next
deploy would put GitHub's value back. Cloudflare never shows a secret's value again, so keep your
own copy.

For `wrangler dev`, put them in `server/.dev.vars`.

| Secret | Deployed | Local | Valid values |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | Required | Required | An OpenAI API key. It pays for everyone's requests, so give its OpenAI project a monthly budget limit |
| `IP_HASH_SECRET` | Required | Required | Any long random text, such as the output of `openssl rand -hex 32`. Changing it resets the per-address limits once |
| `RESEND_API_KEY` | Required | Optional | A Resend API key that may send email. It starts with `re_` |
| `EMAIL_FROM` | Required | Optional | The sender of sign-in codes and alerts: `Rolla <hello@yourdomain.com>` or a bare address, on a domain verified in Resend |
| `ALERT_EMAIL` | Required | Optional | One email address: where the server's alerts and people's feedback go |

Locally, without `RESEND_API_KEY` and `EMAIL_FROM` the server prints sign-in codes in the terminal
instead of emailing them, and without any one of the three email settings it prints alerts there.

One more, optional everywhere: `SENTRY_DSN`, the DSN of a Sentry project (platform: Cloudflare
Workers). With it, the server sends its errors to Sentry: errors nothing caught, and every line it
prints with `console.error`. A report never carries a request's headers, body or query string, nor
the address it came from ([src/shared/worker-sentry.ts](../src/shared/worker-sentry.ts)). Without it,
no reports are sent; a deploy only warns. The phone viewer's deploy reads the same GitHub secret.

### Settings

`[vars]` in [server/wrangler.toml](../server/wrangler.toml), where each one is explained beside its
current value. All are required and none has a default in code: the server refuses every request if
one is missing or not valid, and its log names the problem
([server/src/config.ts](../server/src/config.ts)). A change takes effect with the next deploy.

Money and limits on spending:

| Setting | Valid values |
| --- | --- |
| `FREE_CREDIT_USD` | US dollars, 0 or more |
| `FREE_CREDIT_DAILY_BUDGET_USD` | US dollars, 0 or more |
| `FREE_CREDIT_PER_IP_PER_DAY` | A whole number, 0 or more |
| `MIN_BALANCE_USD` | US dollars, 0 or more |
| `MARKUP_PERCENT` | A percentage, 0 or more |
| `LOW_CREDIT_PERCENT` | A percentage, 0 or more |

Requests:

| Setting | Valid values |
| --- | --- |
| `MAX_CONCURRENT_REQUESTS` | A whole number, 1 or more |
| `MAX_OUTPUT_TOKENS` | A whole number of tokens, 16 or more |
| `MAX_REQUEST_BYTES` | A whole number of bytes, 1 or more |
| `MAX_FORM_BYTES` | A whole number of bytes, 1 or more |
| `REQUEST_HOLD_SECONDS` | Seconds, 1 or more |
| `DISCONNECT_WAIT_SECONDS` | Seconds, 0 or more. Stay below 30: Cloudflare stops a server 30 seconds after its client has gone |
| `ESTIMATE_BYTES_PER_TOKEN` | A number, 1 or more |

The request log:

| Setting | Valid values |
| --- | --- |
| `REQUEST_CONTENT_DAYS` | Days, 0 or more. How long the text of requests and replies is kept. 0 keeps no text, only counts, costs and timings. The app's AI access dialog says 30 days: change both together |
| `REQUEST_CONTENT_MAX_CHARS` | A whole number of characters, 1 or more. Stay at or below 400,000: a database row holds 2,000,000 bytes |

Counting downloads, installs and returning users ([server/src/counts.ts](../server/src/counts.ts)):

| Setting | Valid values |
| --- | --- |
| `SERVER_URL` | The server's own address, without a path. The links in the owner's emails begin with it |
| `SHARED_USE_PER_DAY` | A whole number, 1 or more. The most computers whose use is recorded in a day |
| `SHARED_USE_KEPT_DAYS` | Days, a whole number, 1 or more. [PRIVACY.md](PRIVACY.md) says 13 months: change both together |

Limits per network address, and in total:

| Setting | Valid values |
| --- | --- |
| `PLAN_INTEREST_PER_IP_PER_DAY` | A whole number, 1 or more |
| `FEEDBACK_PER_IP_PER_DAY` | A whole number, 1 or more |
| `FEEDBACK_PER_DAY` | A whole number, 1 or more |
| `FEEDBACK_MAX_CHARS` | A whole number of characters, 1 or more |

Sign-in codes and sessions:

| Setting | Valid values |
| --- | --- |
| `EMAIL_CODE_MINUTES` | Minutes, 1 or more |
| `EMAIL_CODE_ATTEMPTS` | A whole number, 1 or more |
| `EMAIL_CODES_PER_ADDRESS_PER_HOUR` | A whole number, 1 or more |
| `EMAIL_CODES_PER_IP_PER_HOUR` | A whole number, 1 or more |
| `EMAIL_CODES_PER_IP_PER_DAY` | A whole number, 1 or more. Keep it well below `EMAIL_CODES_PER_DAY`, or one network can use up everyone's |
| `EMAIL_CODES_PER_DAY` | A whole number, 1 or more. Keep this plus `FEEDBACK_PER_DAY` within what the Resend plan sends in a day |
| `CHECK_EMAIL` | The address the check after each deploy signs in with ([scripts/check-server.mjs](../scripts/check-server.mjs)): one of [Resend's for tests](https://resend.com/docs/dashboard/emails/send-test-emails), so nobody gets the code. Empty: no address is for that, and the check fails |
| `SESSION_IDLE_DAYS` | Days, 1 or more |
| `SESSION_TOUCH_SECONDS` | Seconds, 1 or more |

The model:

| Setting | Valid values |
| --- | --- |
| `MODEL_PRICES_USD_PER_MTOK` | JSON naming at least one model: `{"<model id>": {"input": 0.20, "cachedInput": 0.02, "output": 1.20}}`. Each price is US dollars per million tokens, 0 or more, and all three are required. A model may also have `"cacheWrite"`, the price of input OpenAI charges extra to keep in its cache, and `"longPrompt": {"aboveTokens": <whole number, 1 or more>, "input": …, "cachedInput": …, "output": …}`, a second set of prices for prompts longer than that |
| `CREDIT_MODEL` | JSON: `{"model": "<model id>", "effort": "<effort>"}`. The model must have a price in `MODEL_PRICES_USD_PER_MTOK`. The effort is one of `none`, `minimal`, `low`, `medium`, `high`, `xhigh` |
| `CREDIT_CHAT_MODEL` | The same, for the chat |
| `CREDIT_CHART_MODEL` | The same, for the flow chart of an instructional. `CREDIT_MODEL` is for everything else |
| `ONLY_APP_REQUESTS` | `true` or `false`. `true`: credit pays only for requests the app makes (see `src/shared/credit-requests.ts`). `false` turns the check off, only for when a released app is refused by mistake |
| `OPENAI_BASE_URL` | The address OpenAI is reached at, without a path: `https://api.openai.com` |

The file also holds the database's id (`database_id` under `[[d1_databases]]`), which
`npx wrangler d1 create rolla-credits` prints once.

## Phone viewer

Settings, in `[vars]` in [phone/wrangler.toml](../phone/wrangler.toml). Those before `IOS_APP_PAGE` are required.

| Setting | Valid values |
| --- | --- |
| `MAX_PHONES_PER_ROOM` | A whole number, 1 or more: the phones that are signed in to the account or came with an older app, some of them about to reconnect. Each other device connected with a code has a room of its own |
| `MAX_COMPUTERS_PER_ACCOUNT` | A whole number, 1 or more: the computers of one account that wait for its phones at once |
| `HOST_SILENT_SECONDS` | A whole number of seconds, more than 25, which is how often a computer says it is there. Silent for longer, phones are told it can't be reached |
| `ROOM_MEMORY_DAYS` | A whole number of days, 1 or more: how long it is remembered why a computer left, and when, or that it is done with a room. [PRIVACY.md](PRIVACY.md) tells people how long, so change the two together |
| `MAX_MESSAGE_BYTES` | A whole number of bytes, 1 or more |
| `ALERT_AFTER_SECONDS` | A whole number of seconds, 1 or more: how long a computer has to be away before phones that asked are alerted. Longer than Rolla takes to start again after an update |
| `ALERT_CHECK_SECONDS` | A whole number of seconds, 1 or more: how often a room looks for a computer gone silent when only alerts depend on it |
| `ALERT_DAYS` | A whole number of days, 1 or more: how long a phone gets alerts after Rolla was last open on it. [PRIVACY.md](PRIVACY.md) tells people how long, so change the two together |
| `APNS_URL`, `APNS_SANDBOX_URL` | The `https://` addresses of Apple's push service and its sandbox, or of a relay to them |
| `IOS_APP_ID` | The iPhone app's bundle id |
| `IOS_APP_PAGE`, `ANDROID_APP_PAGE` | The `https://` address of the app in the App Store and on Google Play. Empty until it is there: the page behind the QR code and Rolla's Phone dialog then say it isn't in that store yet, and with both empty Get started leaves its phone step out. Rolla takes only `apps.apple.com` and `play.google.com` addresses |
| `RELAY_PAGE` | The `https://` address of a page about a relay. Empty while there is none |
| `REQUIRE_ACCOUNT` | `true` or `false`. `true`: only a computer signed in to a Rolla account may connect phones, which the server asks the credits server about (`CREDITS` under `[[services]]` in the same file). `false` lets any computer, for a server without accounts |

One secret, optional. Unlike the credits server's secrets it is kept only in Cloudflare: set it with
`cd phone && npx wrangler secret put STATS_TOKEN`, and no deploy changes it. For `wrangler dev`, put
it in `phone/.dev.vars`.

| Secret | Valid values | Without it |
| --- | --- | --- |
| `STATS_TOKEN` | Any long random text. It is the bearer token `GET /stats` asks for | `/stats` is not served |

`SENTRY_DSN` (optional) is not set this way: each deploy sets it from the GitHub secret of the same
name, as for the credits server. Its reports tag each with `worker: phone` and leave room names out.
`APNS_KEY_P8`, `APNS_KEY_ID` and `APNS_TEAM_ID` (optional, all three or none) are set the same way: the key
that alerts to iPhones are sent with ([how to make one](../phone/README.md#alerts)).

## Phone app

Read when the app's interface is built (`npm run build` in [mobile/](../mobile/README.md)).

| Variable | Valid values | Without it |
| --- | --- | --- |
| `ROLLA_PHONE_URL` | The address of the phone server your Rolla uses: where a typed code is looked up. A scanned code names its own. Also read from `.env`, where `MAIN_VITE_ROLLA_PHONE_URL` does as well | The app has no **Type the code** button, only scanning |
| `ROLLA_CREDITS_URL` | The address of the credits server, which has the accounts and emails reported quiz questions to its owner, or `off`. Also read from `.env`, where `MAIN_VITE_ROLLA_CREDITS_URL` does as well | Nobody can sign in with their email on the phone, which then takes codes only, and there is no **Report question** button |
| `ROLLA_FFMPEG` | An ffmpeg to draw the phone app's icon with | The one `npm ci` installs |
| `ROLLA_SKIP_ICON` | `1` leaves the iPhone icon alone, where there is no display to draw it with | The icon is drawn if missing |

## GitHub

What the workflows in [.github/workflows/](../.github/workflows/) read. The `server` environment is
under Settings > Environments; repository secrets and variables are under Settings > Secrets and
variables > Actions. A workflow that runs in the `server` environment reads both.

| Name | Kind | Where | Used by | Required |
| --- | --- | --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Secret | Repository | Server and phone deploys | Yes. A token that may edit Workers Scripts and D1 on the account |
| `CLOUDFLARE_ACCOUNT_ID` | Secret | `server` environment | Server and phone deploys | Yes |
| `OPENAI_API_KEY`, `IP_HASH_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `ALERT_EMAIL` | Secrets | `server` environment | Server deploy | Yes, all five (see [Secrets](#secrets)) |
| `SENTRY_DSN` | Secret | Repository or `server` environment | Server and phone deploys: where both Workers send error reports | No. Without it, the Workers send none |
| `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID` | Secrets | `server` environment | Phone deploys: the key that alerts to iPhones are sent with, its id and the Apple team | No. Without all three, there are no alerts |
| `ROLLA_CREDITS_URL` | Variable | Repository | Release: becomes `MAIN_VITE_ROLLA_CREDITS_URL`. Mobile and Android store build: where people sign in and reported quiz questions go | No. Without it, released apps offer no Rolla credit, and the phone app has no email sign-in and can't report a question |
| `ROLLA_PHONE_URL` | Variable | Repository | Release: becomes `MAIN_VITE_ROLLA_PHONE_URL`. Mobile and Android store build: where the phone app signs in to a library and looks up typed codes | No. Without it, released apps have no Phone button, and the phone app only scans codes |
| `ROLLA_SENTRY_DSN` | Variable | Repository | Release: becomes `MAIN_VITE_SENTRY_DSN`. The DSN of the Sentry project for the app (platform: Electron) | No. Without it, released apps send no crash reports |
| `SENTRY_AUTH_TOKEN` | Secret | Repository | Release: uploads source maps, with `SENTRY_ORG` and `SENTRY_PROJECT` | No. Without it, stack traces in crash reports point into minified code |
| `SENTRY_ORG`, `SENTRY_PROJECT` | Variables | Repository | Release: which Sentry project gets the source maps | Yes, when `SENTRY_AUTH_TOKEN` is set |
| `MAC_CERTIFICATE_P12`, `MAC_CERTIFICATE_PASSWORD` | Secrets | Repository | Release: become `CSC_LINK` and `CSC_KEY_PASSWORD` | Yes, unless `ROLLA_ALLOW_UNSIGNED_MAC` is `true`. Without them the Mac app is ad-hoc signed |
| `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Secrets | Repository | Release: notarize the Mac app. `APPLE_API_KEY_P8` is the text of the `.p8` file | Yes, unless `ROLLA_ALLOW_UNSIGNED_MAC` is `true`. Without them the Mac app and `.dmg` are not notarized |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `ROLLA_AZURE_ENDPOINT`, `ROLLA_AZURE_ACCOUNT`, `ROLLA_AZURE_PROFILE`, `ROLLA_AZURE_PUBLISHER` | Secrets | Repository | Release: sign the Windows app | Yes, unless `ROLLA_ALLOW_UNSIGNED` is `true`. Without all seven, the Windows app is unsigned |
| `MICROSOFT_STORE_TENANT_ID`, `MICROSOFT_STORE_CLIENT_ID`, `MICROSOFT_STORE_CLIENT_SECRET` | Secrets | Repository | Microsoft Store: send each published release there ([how to make them](MICROSOFT_STORE.md#setting-it-up)) | No. Without all three, releases don't go to the Store |
| `ROLLA_ALLOW_UNSIGNED` | Variable | Repository | Release: `true` lets a release go ahead when Windows would warn before opening its installer ([scripts/check-signatures.mjs](../scripts/check-signatures.mjs)); the draft release lists them | No. Without it, a release whose Windows installer would warn stops before it is drafted |
| `ROLLA_ALLOW_UNSIGNED_MAC` | Variable | Repository | Release: the same for the Mac app. macOS refuses to open an unsigned app until the person allows it in System Settings, and the app can't install its own updates; the draft release says so | No. Without it, a release whose Mac app isn't signed and notarized stops before it is drafted |
| `ROLLA_YTDLP_AUTO_PUBLISH` | Variable | Repository | yt-dlp: `true` publishes the releases that only bring a newer YouTube downloader, once their build and tests pass ([.github/workflows/yt-dlp.yml](../.github/workflows/yt-dlp.yml)) | No. Without it, they wait as drafts and an issue says so |

Released apps send crash reports to the Sentry project in `ROLLA_SENTRY_DSN`. To create the
token for source maps, use an organization token in Sentry (Settings > Developer Settings >
Organization Tokens), then save it with `gh secret set SENTRY_AUTH_TOKEN`.

To set a secret without it reaching your shell history, let `gh` ask for the value:

```bash
gh secret set RESEND_API_KEY --env server
```

# Make your own version

Rolla is under the [MIT License](../LICENSE): take it, change it, and share what you make. Nothing here has to be changed first. That includes the name and the logo, which you may keep.

## For yourself

Follow the [quick start](DEVELOPMENT.md#quick-start-from-source), change what you like, and make the app with `npm run dist`.

- **It never updates itself**, so an official release can't replace your changes.
- **YouTube downloads stop working now and then**, when YouTube changes something. Then run `npm run ytdlp:update` and `npm run setup`, and make the app again.
- **With the same name, it is the same app to your computer:** installing it replaces the Rolla that is there, and it opens the same library. To have both, give yours its own `name` and `appId`, below.

## Settings of your version

[app.config.json](../app.config.json) says whose version this is. All of it may stay as it is.

| Setting | What it decides |
| --- | --- |
| `name` | The app's file, its menu, its data folder and the names of the installers. Text inside the app says "Rolla" whatever this is |
| `appId` | What the operating system knows the app by |
| `repository` | Where bug reports and the links to the code, the releases and the privacy policy go |
| `website` | The Help link in the phone app, and the address on exported charts |
| `discord` | The Discord button. `""` hides it |
| `microsoftStore` | The names the Microsoft Store gave the app, for its [Store package](MICROSOFT_STORE.md), and its Store ID and price, for sending releases there. Take it out unless you have your own: releases then make no such package |

The logo is drawn by [scripts/brand.mjs](../scripts/brand.mjs) ([BRAND.md](BRAND.md)).

These name the original project too, and are changed by hand: `README.md`, `DISCLAIMER.md` (where to report a security problem), `docs/PRIVACY.md`, `package.json`, `phone/public/index.html`, the maintainer in `electron-builder.yml`, and the website in `site/`.

## For other people

Your fork can build and release the app for every platform:

1. Turn on workflows in the fork's **Actions** tab.
2. Under **Settings > Secrets and variables > Actions > Variables**, set `ROLLA_ALLOW_UNSIGNED` and `ROLLA_ALLOW_UNSIGNED_MAC` to `true`, unless you have [certificates to sign with](DEVELOPMENT.md#releasing). People then have to allow the app the first time they open it, and the draft release says how.
3. Push a tag, as in [Releasing](DEVELOPMENT.md#releasing), and publish the draft it makes.

Those copies update themselves from your fork's releases. On a Mac, an unsigned app only says that there is a new version. To have a build you make on your own computer follow your releases as well, set `ROLLA_UPDATE_REPOSITORY=owner/name` for `npm run dist`.

If you turn on the `yt-dlp` workflow, it drafts a release with each new YouTube downloader.

## Servers

The app works without any of them, with your own API key.

| Server | Without it |
| --- | --- |
| [Credits server](../server/README.md) | No free credit, and no count of downloads, installs or people who come back |
| [Phone server](../phone/README.md) | No Phone button, so no phone app |
| Sentry | No crash reports |

Their addresses are [settings](CONFIGURATION.md) too. The `Server` and `Phone` workflows deploy to Cloudflare, and fail until your fork has its own account's secrets: turn them off if you don't use them.

## The phone app

It works with your version as it is: a scanned code says which server to use. For **Type a code** as well, build it with `ROLLA_PHONE_URL` set to your phone server's address; on GitHub that is the repository variable of the same name. `ROLLA_CREDITS_URL`, your credits server, adds signing in by email and the **Report question** button in the same way. Google Play asks for one in apps whose content an AI writes.

To put it in a store, or on a phone beside the original, it needs its own id in place of `one.rolla.app`:

- `mobile/capacitor.config.json`
- **iPhone:** `PRODUCT_BUNDLE_IDENTIFIER` in `mobile/ios/App/App.xcodeproj/project.pbxproj` (twice)
- **Android:** `applicationId` in `mobile/android/app/build.gradle` and `package_name` in `mobile/android/app/src/main/res/values/strings.xml`

The name under its icon is `CFBundleDisplayName` in `mobile/ios/App/App/Info.plist`, and `app_name` in the same `strings.xml`.

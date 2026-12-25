# iOS distribution (Wx)

App identity: display name **Wx**, slug `weather`, bundle id / Android package `com.somefamilies.weather`,
URL scheme `wx`. Config: `apps/mobile/app.json`, `apps/mobile/eas.json`. The icon / splash in
`apps/mobile/assets/images/` are **placeholders** (dark background, radar rings, "Wx"; generated with Pillow).
Replace `icon.png` (1024x1024, no alpha) when there is real art.
`ITSAppUsesNonExemptEncryption: false` is set (HTTPS only), so TestFlight builds skip the export-compliance prompt.

Install the CLI once with `npm install -g eas-cli` (npm prints deprecation warnings for eas-cli's own dependencies during the install; they are harmless). All `eas` commands run from `apps/mobile`. You need an Apple Developer Program membership.

## One-time setup

```bash
cd apps/mobile
eas login
eas init                 # creates the EAS project; writes extra.eas.projectId into app.json
eas update:configure     # adds updates.url (needs the projectId) and checks runtimeVersion
eas device:create        # only for internal-distribution builds on specific phones (registers UDIDs)
```

Commit the `app.json` changes `eas init` / `update:configure` make.

## Your own phone (dev build)

```bash
eas build --profile development-device --platform ios   # accept push credential setup
```

Install from the build page link (needs the device registered via `device:create`), then `pnpm dev:mobile`
and open the dev client. `development-device` points at `https://wx.somefamilies.com`; the simulator
`development` profile points at `http://localhost:8000`.

## TestFlight for the family

```bash
eas build --profile production --platform ios
eas submit --profile production --platform ios --latest
```

`production` auto-increments the build number (`appVersionSource: remote`). The first submit asks for App Store
Connect access (it can create the app record for `com.somefamilies.weather`).
`eas.json` `submit.production.ios.ascAppId` (6846579871, the app's Apple ID in App Store Connect) lets submit run
non-interactively, so one command does both: `eas build --profile production --platform ios --auto-submit --non-interactive`.

In App Store Connect > TestFlight:
- **Internal testers** (up to 100, must be users on your App Store Connect team with a role): available as soon as
  the build finishes processing, no review. Simplest for a few family members: invite them as users.
- **External testers** (up to 10,000, anyone with an email or public link): the first build of a version needs a
  short Beta App Review. Add a group, add testers or enable a public link.
- Testers install the TestFlight app and accept the invite. **Builds expire 90 days after upload**: upload a new
  build before then (or testers lose access). OTA updates (below) do not extend this.

## Over-the-air updates (expo-updates)

Builds have `channel`s in `eas.json` (development / preview / production) and `runtimeVersion` policy
`appVersion` (the `version` in `app.json`). A build only receives updates published to its channel for the
same runtime version.

```bash
EXPO_PUBLIC_API_URL=https://wx.somefamilies.com \
EXPO_PUBLIC_SENTRY_DSN=https://c28edf78d25858b55fbe88fe98dfb950@o4512607178850304.ingest.us.sentry.io/4512607185797120 \
EXPO_PUBLIC_GIT_SHA=$(git rev-parse --short HEAD) \
eas update --channel production --environment production --platform ios --message "what changed"
npx sentry-expo-upload-sourcemaps dist     # source maps for this update (see Crash reporting)
```

**Always set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_SENTRY_DSN`**: `eas update` does not read the build profile's `env` in `eas.json`, there is no
`apps/mobile/.env`, and without them the bundle falls back to `http://localhost:8000` on native (every phone loses the
backend) and crash reporting is off for everyone on the update. Check before trusting a publish: `grep -a -c wx.somefamilies.com apps/mobile/dist/_expo/static/js/ios/*.hbc`.
`--environment` is required with `--non-interactive`.
`EXPO_PUBLIC_GIT_SHA` only labels the bundle: Settings' footer shows it after the version ("Wx 1.3.0 (build 14) · d9e3b57"),
with the running update on the line below ("Update 01a2870d · Dec 17, 3:31 PM", or "Built-in", then the channel, "Production", on its own line
for the bundle inside the binary). Settings → Check for update fetches a published update and offers "Restart to apply".

**This is the default way to ship, new features included**: any JS / asset-only change, no review, applied on the next app
launch (downloaded in the background, shown on the following start). The version stays the same; Settings' footer shows which
update is running. The free Expo plan has 15 iOS builds a month (reset on the 1st; no builds beyond that, no charge), so
keep them for native changes. A **new build is required** when you:
- add or upgrade a native module (any dependency with native code, an Expo SDK bump);
- change native config in `app.json` (plugins, `infoPlist`, bundle id, icon / splash, permissions);
- changed `version` in `app.json` (the runtime version): older builds stop receiving updates, by design.

Bump the version (`pnpm version:minor`) in the same commit as the native change, never for a JS-only one, then run
`pnpm release:ios`. Until that build is installed, updates published from `main` reach nobody, so batch native changes.
A new build is also needed before the installed one expires (90 days after upload).

If an update uses a native API the installed build lacks it will crash: when in doubt, bump `version` and rebuild.

## Crash reporting (Sentry)

Project `somefamilies/wx-mobile` (https://sentry.io). The app reports crashes, JS errors, render errors (the root
`ErrorBoundary`), all navigations as traces (`tracesSampleRate` 1.0 while there are only a few testers), logs, and a masked replay of the ~minute before an error. The DSN is public
and set in `eas.json` `env` (`EXPO_PUBLIC_SENTRY_DSN`) for the `development-device`, `preview` and `production` builds; the
simulator profile, local dev, tests and the web export have none, so Sentry is off there. The `@sentry/react-native/expo`
plugin in `app.json` is native config: the first build with it needs a new binary (bump `version`), not an OTA update.

**Readable stack traces need `SENTRY_AUTH_TOKEN`** (source maps + dSYMs). Until it exists, builds still succeed
(`SENTRY_ALLOW_FAILURE=true` in `eas.json` turns the failed upload into a warning in the build log) and Sentry shows
minified frames. One-time setup (owner):

1. Sentry → Settings → Developer Settings → **Organization Tokens** (`somefamilies`) → Create token, name it `eas-builds`.
   Organization tokens get the CI scope (`org:ci`), which covers release, source map and debug-file uploads. (A personal
   token works too if it has `project:releases` and `org:read`.)
   Copy it once; never commit it or paste it into chat.
2. Store it in EAS for the environments of the release builds (`production`, `preview`; `development-device` is a Debug
   build, which never uploads: Metro symbolicates there):
   ```bash
   cd apps/mobile
   eas env:create --name SENTRY_AUTH_TOKEN --value <token> --visibility secret --environment production --environment preview
   ```
   `secret` values never leave Expo's servers: fine for EAS Build, but they cannot be pulled for the local OTA upload below.
3. For OTA uploads, also put it in `apps/mobile/.env.local` (git-ignored by `.env*.local`):
   `SENTRY_AUTH_TOKEN=<token>`. `npx sentry-expo-upload-sourcemaps dist` reads it from there.

Check: the next `eas build` log's Xcode phases show `sentry-cli` upload output instead of `warning: sentry-cli` lines, and
Sentry → wx-mobile → Settings → Source Maps / Debug Files list the new build.

**OTA updates**: right after `eas update` (which writes `apps/mobile/dist`), run from `apps/mobile`
`npx sentry-expo-upload-sourcemaps dist` (a bin of `@sentry/react-native`; there is no `@sentry/expo-upload-sourcemaps` package). The uploaded maps match by Debug ID and have no release, which is expected
(an update applies to several builds). Events from an update carry `expo.updates.update_id` / `expo.updates.channel`
tags; the environment is the update channel (`production`, `preview`, `development-device`).

Release / dist are the SDK defaults: `com.somefamilies.weather@<version>+<build number>`, the same values the EAS upload
uses. Optional: connect Sentry in the Expo dashboard (Account settings → Connections) to see issues per deployment.

## Forcing an update

Old builds are not supported (no backward compatibility). Every build has its own `expo.version` (`pnpm release:ios` sees to it).
To force testers onto a build, set `MIN_APP_VERSION=<version>` (dotted numeric, e.g. `1.2.0`) in `/opt/weather/.env` on the VM and restart
the backend; `/api/config` then returns `minAppVersion` and older native builds show a blocking "Update required" screen on launch / foreground
(web is never gated). Unset or empty turns it off; a malformed value is logged and ignored.
It can't tell over-the-air updates of one version apart: publish the app update before deploying a backend change that breaks the previous one.

## Push alerts

The device needs a build with the push credentials (the `development-device` / `production` builds; not Expo Go).
After `eas init`: build, install, turn on the switch on the Settings screen (gear), then "Send test notification".
Backend side: `docs/CLOUD.md` and the Push section of `CLAUDE.md`.

## Basemap on native

MapTiler's key is origin-restricted and native image downloads send no Origin header (403 / blank map). Native
therefore loads basemap tiles from the backend proxy `GET /api/basemap/{style}/{z}/{x}/{y}.png`
(`backend/basemap.py`), which fetches from MapTiler with `Origin` / `Referer` = `BASEMAP_ORIGIN`
(default `https://wx.somefamilies.com`). Web still loads MapTiler directly.
- Only `streets-v2-dark` / `streets-v2-light`, z 0-18, x/y in range; otherwise 404. 503 without `MAPTILER_API_KEY`,
  502 on upstream failure, 429 over 900 requests / min / IP.
- Cache: 400 tiles in memory (`BASEMAP_MEM_TILES`), disk `DATA_DIR/basemap` (refetched after
  `BASEMAP_DISK_MAX_AGE_DAYS`=30, pruned oldest-first above `BASEMAP_DISK_MAX_MB`=500), one shared upstream fetch
  per tile, `Cache-Control: public, max-age=2592000, immutable`.
- Production deploy needed for the proxy to exist on `wx.somefamilies.com`; the native build depends on it.

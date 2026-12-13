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
EXPO_PUBLIC_API_URL=https://wx.somefamilies.com eas update --channel production --environment production --platform ios --message "what changed"
```

**Always set `EXPO_PUBLIC_API_URL`**: `eas update` does not read the build profile's `env` in `eas.json`, there is no
`apps/mobile/.env`, and without it the bundle falls back to `http://localhost:8000` on native (every phone loses the
backend). Check before trusting a publish: `grep -a -c wx.somefamilies.com apps/mobile/dist/_expo/static/js/ios/*.hbc`.
`--environment` is required with `--non-interactive`.

A JS / asset-only change ships this way, no review, applied on the next app launch (downloaded in the
background, shown on the following start). A **new build is required** when you:
- add or upgrade a native module (any dependency with native code, an Expo SDK bump);
- change native config in `app.json` (plugins, `infoPlist`, bundle id, icon / splash, permissions);
- bump the runtime version (change `version` in `app.json`): old builds then stop receiving updates, by design.

If an update uses a native API the installed build lacks it will crash: when in doubt, bump `version` and rebuild.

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

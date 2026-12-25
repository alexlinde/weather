# Cloud Deployment — Google Cloud Platform

## Overview

The weather radar app runs on a single GCE (Google Compute Engine) VM with Docker Compose. Caddy handles TLS termination and reverse proxies to the FastAPI app container. All deployment is managed through `deploy.sh`.

```
┌─────────────────────────────────────────────────────────┐
│  GCE VM: weather-radar (e2-highmem-2, us-east4-c)      │
│  Static IP: 34.150.245.96                               │
│                                                         │
│  ┌─────────────────────────────────────────────┐        │
│  │  Caddy (caddy:2-alpine)                     │        │
│  │  :80 → reverse_proxy app:8080               │        │
│  │  :443 → auto-TLS for wx.somefamilies.com    │        │
│  └──────────────────┬──────────────────────────┘        │
│                     │                                   │
│  ┌──────────────────▼──────────────────────────┐        │
│  │  App (weather-app-1)                        │        │
│  │  Python 3.15 + FastAPI + uvicorn :8080      │        │
│  │  Serves API + Expo web export (backend/web) │        │
│  │  Volume: ./data:/data (persistent cache)    │        │
│  └─────────────────────────────────────────────┘        │
└─────────────────────────────────────────────────────────┘
```

## Infrastructure

| Resource | Value |
|----------|-------|
| GCP Project | `weather-radar-prod` |
| VM Name | `weather-radar` |
| Machine Type | `e2-highmem-2` (2 vCPU, 16 GB RAM) |
| Zone | `us-east4-c` |
| OS | Debian 12 |
| Boot Disk | 20 GB |
| Swap | 4 GB swapfile (`/swapfile`, persisted in `/etc/fstab`) |
| Static IP | `34.150.245.96` (reserved as `weather-radar-ip`) |
| Domain | `wx.somefamilies.com` (DNS A record → static IP) |
| Firewall | `allow-http-https` rule: TCP 80, 443 with tag `http-server` |
| OS Login | Enabled project-wide for service account SSH |

## Service Account

A dedicated service account handles non-interactive deployments so you never need `gcloud auth login`.

| Field | Value |
|-------|-------|
| Email | `deployer@weather-radar-prod.iam.gserviceaccount.com` |
| Key File | `.gcp-key.json` (project root, gitignored) |
| Configured via | `GCP_SA_KEY=.gcp-key.json` in `.env` |

**IAM Roles:**

| Role | Purpose |
|------|---------|
| `roles/compute.instanceAdmin.v1` | Start/stop VM, manage SSH keys |
| `roles/compute.osAdminLogin` | SSH into VM with sudo via OS Login |
| `roles/iam.serviceAccountUser` | Act as default compute service account |
| `roles/iap.tunnelResourceAccessor` | SSH tunnel access |

**Auth flow in `deploy.sh`:**
1. Reads `GCP_SA_KEY` from the local `.env` (or falls back to `.gcp-key.json` in project root)
2. Calls `gcloud auth activate-service-account --key-file=...`
3. When SSHing as the SA, OS Login creates user `sa_XXXXXXXXXX` which requires `sudo` for docker/git
4. `deploy.sh` detects SA auth and automatically prefixes remote commands with `sudo`
5. If no key file is found, falls back to whatever gcloud credentials are active. In that case no `sudo` prefix is added, so `git pull` in `/opt/weather` (and docker) fail with permission errors on the VM. Provide the SA key, or run the commands by hand via `./deploy.sh ssh` with `sudo`.

**Regenerating the key** (if compromised or expired):
```bash
# Revoke old key
gcloud iam service-accounts keys list \
  --iam-account=deployer@weather-radar-prod.iam.gserviceaccount.com
gcloud iam service-accounts keys delete KEY_ID \
  --iam-account=deployer@weather-radar-prod.iam.gserviceaccount.com

# Create new key
gcloud iam service-accounts keys create .gcp-key.json \
  --iam-account=deployer@weather-radar-prod.iam.gserviceaccount.com
```

## Docker Setup

### Dockerfile (multi-stage)

1. **Stage 1 (web):** `node:26-slim` — installs the pnpm version pinned in `package.json#packageManager` via `npm install -g` (Node 25+ has no corepack), `pnpm install --frozen-lockfile`, then `expo export --platform web`. The web bundle uses its own origin as the API base, so no URL is baked in.
2. **Stage 2 (runtime):** `python:3.15-slim` — installs `backend/requirements.txt`, copies `backend/` and the web export into `backend/web/`, runs uvicorn on port 8080 (`DATA_DIR=/data`)

### docker-compose.prod.yml

Two services:
- **caddy** — Caddy 2 reverse proxy. Listens on ports 80/443, auto-provisions TLS certificates for `wx.somefamilies.com` via Let's Encrypt. Config in `Caddyfile`. Persistent volumes for TLS certs (`caddy_data`, `caddy_config`).
- **app** — The weather radar application. Exposes port 8080 to the Docker network only (not host). Mounts `./data:/data` for persistent MRMS cache. Reads its configuration (`WU_API_KEY`, `MAPTILER_API_KEY`, ...) from `.env` on the VM.

### docker-compose.yml (local dev)

Single `app` service, maps host port 8000 → container port 8080. No Caddy, no TLS.

## Deploying

### Standard deploy (push code changes)

```bash
./deploy.sh deploy
```

This:
1. Refuses if HEAD is not pushed to `origin/main`, then builds the committed HEAD (a `git archive`, so local edits
   are never shipped) with **Cloud Build** (`cloudbuild.yaml`: buildx on `E2_HIGHCPU_8`, ~2.5 min, layer cache in the
   registry as `:buildcache`) and pushes `us-east4-docker.pkg.dev/weather-radar-prod/weather/app:{sha,latest}`.
   Stops if the build fails; nothing on the VM changes.
2. SSHs into the VM, `git pull --ff-only` in `/opt/weather/` (compose file, Caddyfile)
3. `docker compose pull app && up -d` (the image is never built on the VM), then prunes old images
4. Waits 5 seconds and checks `/health`

Why not build on the VM: on 2026-12-14 a cold build of the web export next to the live app ran the 8 GB VM out of
memory and froze it (no SSH, no HTTP) until a hard reset. Rollback: `APP_TAG=<sha> docker compose -f
docker-compose.prod.yml up -d` on the VM (the registry keeps the 5 most recent images; older than 7 days are deleted).

Permissions (set up 2026-12-14): the VM's compute service account reads the `weather` Artifact Registry repo (its
`devstorage.read_only` scope is enough; root's docker uses `gcloud auth configure-docker us-east4-docker.pkg.dev`).
Cloud Build runs as the compute default SA (repo writer, log writer). The `deployer` SA can submit builds:
`cloudbuild.builds.editor`, `serviceusage.serviceUsageConsumer`, `logging.viewer`, `storage.bucketViewer` (gcloud lists
the project's buckets to verify the staging bucket), `iam.serviceAccountUser` on the compute SA, and object admin +
legacy bucket reader on `gs://weather-radar-prod_cloudbuild` only (sources expire after 7 days).

Disk: the VM has a 20 GB disk; with no builds on the VM it holds the image (~550 MB), radar data (2.6–4.5 GB, see
Disk space) and the OS. The systemd journal is capped at 200 MB (`/etc/systemd/journald.conf.d/size.conf`:
`SystemMaxUse=200M`, set 2026-12-12). A manual deploy must check each step's exit status, not just pipe it through `tail`.

Docker layers cache the pip and pnpm installs (manifests are copied first), so a code-only change re-runs just the `COPY packages/ apps/` + `expo export` and `COPY backend/` steps; the web export is the slow part.

After restart the app seeds its MRMS frame cache from S3 (about 3 minutes for a fresh 60-frame seed, much less on a restart with a warm disk cache; the first deploy of the 33-level pipeline rebuilds every frame, ~660 MB download). The frontend retries automatically during this time.

### Other commands

```bash
./deploy.sh status    # Container status + health check
./deploy.sh logs      # Tail production logs (Ctrl+C to exit)
./deploy.sh ssh       # Open a shell on the VM
./deploy.sh stop      # Stop containers + VM (saves money)
./deploy.sh start     # Start VM + containers
./deploy.sh setup     # One-time: create VM, reserve IP, install Docker, clone repo
```

### Typical workflow

```bash
# 1. Make changes locally, test with the local dev servers
pnpm dev:backend   # and pnpm dev:mobile; `pnpm build:web` to check the static export

# 2. Commit and push to GitHub
git add -A && git commit -m "description" && git push

# 3. Deploy to production
./deploy.sh deploy

# 4. Verify
./deploy.sh status
```

## VM Layout

```
/opt/weather/                    ← git repo (cloned from GitHub)
├── backend/                     ← Python backend
├── apps/, packages/             ← Expo app + shared TS (web export built inside Docker)
├── data/                        ← Persistent MRMS cache (bind-mounted at /data); layout in backend/disk_cache.py
├── .env                         ← production secrets/config (WU_API_KEY, WU_DEFAULT_STATION, MAPTILER_API_KEY, ...)
├── Caddyfile                    ← Caddy reverse proxy config
├── docker-compose.prod.yml      ← Production compose (Caddy + app)
└── Dockerfile                   ← Multi-stage build
```

The `data/` directory persists across container rebuilds since it's a bind mount. It contains the MRMS radar cache (`raw/{level}/` GRIB2 for all 33 levels, kept 1 hour, plus `tilt_grids/` decoded frames; 0.5–3 GB depending on the weather, see Disk space). Push alert state (registered devices and sent-alert records) lives in `data/push/{devices,sent}.json`, so it survives rebuilds; deleting `data/` unregisters every device. On a fresh deploy the app re-seeds from S3; on a restart it warms from the existing disk cache.

## Push alerts and nowcast

- Push: a 60 s poller in the app container sends via Expo push (`PUSH_POLLER=0` disables it). A device gets at most one notification per alert, naming every saved location it covers; updates notify again only if they escalate (rules: `backend/push.py` docstring). A device whose app hasn't been opened for 90 days is removed, at least 7 days after an "open Wx" notice was sent to it; the app re-registers on launch, and at most daily on return to the foreground. Set `PUSH_TIME_SENSITIVE=1` only after the iOS app has the time-sensitive notifications entitlement. Push needs an EAS device build; see `CLAUDE.md`.
- Nowcast: after each new radar frame a background thread (`nowcast.warm`) builds motion fields (four dense CONUS composites, ~400 MB transient) under a pipeline decode slot, so it shares the decode memory budget with the pipeline. Count this against the VM memory (see Memory & Swap).

## TLS / HTTPS

Caddy automatically provisions and renews TLS certificates from Let's Encrypt for `wx.somefamilies.com`. No manual certificate management needed. The `Caddyfile` is minimal:

```
wx.somefamilies.com {
    reverse_proxy app:8080
}

:80 {
    reverse_proxy app:8080
}
```

The `:80` block handles plain HTTP for the health check endpoint on localhost. External HTTP requests to `wx.somefamilies.com` are automatically redirected to HTTPS by Caddy.

## DNS

An A record points `wx.somefamilies.com` to the VM's static IP (`34.150.245.96`). This was configured in the domain registrar's DNS settings.

## Memory & Swap

The VM is an **`e2-highmem-2` (2 vCPU, 16 GB)** with a 4 GB swapfile. The app container is capped at **10 GB with no extra swap** (`mem_limit` / `memswap_limit` in `docker-compose.prod.yml`): if the app ever overruns, the kernel OOM-kills the container and `restart: unless-stopped` brings it back (it re-warms from the disk cache in ~20 s), instead of the whole VM swapping into a freeze. Caddy and the OS use the remaining ~6 GB.

### Where the memory goes

Per frame, the sparse CSR grids cost 8 bytes per cell with echo, so memory scales with the weather. On an active day (2026-12-14, composite ~3.4 M cells with echo) a frame is **~145 MB** in memory: 8 display levels ~86 MB, composite ~26 MB, products ~33–45 MB (QPE, VIL, echo tops; see `MRMS.md`). A quiet frame is ~19 MB. Transients on top: each GRIB2 decode peaks at ~450 MB (3 concurrent, `DECODE_CONCURRENCY`), a 0.005° rotation decode ~1.5 GB (holds every decode slot), a motion field pair ~400 MB.

Until 2026-12-14 the caches were bounded by entry count only. The frame cache (30 frames) alone reached **~4.4 GB** on an active day, the atlas tile cache up to 1 GB, and glibc kept **~2 GB of freed memory** in its per-thread arenas (the many decode / download / request threads each grow an arena of freed numpy buffers, which RSS never gives back). That OOM-killed the app at 6.7 GB on the 8 GB VM. Fixes:

1. **Byte budgets** for every in-memory cache (env, MB): `TILT_CACHE_MB` (frames, default **3072**; 1536 until 2026-12-24), `TILE_CACHE_MB` (atlas tiles, **256**), `COMPOSITE_TILE_CACHE_MB` (2D tiles, **192**), `OVERVIEW_CACHE_MB` (**96**). The old count variables still work as an extra cap (`TILT_CACHE_SIZE` default 30; `TILE_CACHE_SIZE`, `COMPOSITE_TILE_CACHE_SIZE`, `OVERVIEW_CACHE_SIZE` unset by default).
2. **Lazy display levels.** Only 3D / volume atlas tiles read the 8 display-level grids (60 % of a frame), so a frame-cache miss loads only the composite and products, and under the byte budget the display grids of the least recently used frames are dropped before whole frames. The 2D data of all 30 loop frames stays in memory on an active day (only 18 fitted in the former 1536 MB on 2026-12-24). Startup (pre-render, motion) therefore loads 2D data only, which removed the ~4 GB jump right after a restart.
3. **Tile caches first.** Tile and overview endpoints look their entry up with the current revs from the timestamps list before touching the frame, so cached ones never pull a frame into memory. Reflectivity overviews are pre-rendered and stored gzipped (~10 MB for 30 frames).
4. **glibc malloc** (`Dockerfile`): `MALLOC_ARENA_MAX=2` and `MALLOC_MMAP_THRESHOLD_=1048576` (every allocation of 1 MB or more is its own mmap and goes back to the OS when freed), plus `malloc_trim(0)` after the seed and after each refresh that built a frame (`main.release_free_memory`).

### Measured (2026-12-14, active day, `TILT_CACHE_MB=1536`)

Local Docker container from the runtime image (`python:3.15-slim`, glibc), `--cpus 2 --memory 7g` to mirror the VM; RSS sampled every 5 s from `/proc/self/status`, cache bytes from the caches themselves, `mallinfo2()` for heap in use vs free. "Load" = a synthetic client fetching 7,175 tiles across the last 30 frames (composite z5/z6, atlas z5/z7, all products, overviews, nowcast) twice, 8 concurrent.

| Scenario | Before (HEAD) | After |
|---|---|---|
| Cold seed, 60 frames from S3 (+ products) | climbs with every frame: 1.4 GB at 1 min, 3.3 GB at 4 min, 4.6 GB at 30 frames, **5.8–6.8 GB** while attaching products (HWM 7.0 GB), ~2 GB of it free-but-retained heap | **plateaus at ~2.0–2.5 GB**, peak 2.95 GB (HWM 3.3 GB) |
| Cold seed, then load | **OOM-killed** (7 GB cap) as soon as clients hit it | peak 4.0 GB (HWM 4.1 GB), 2.4–2.8 GB under load |
| Warm restart (61 frames on disk) | **5.3 GB after 30 s** (pre-render loads 30 full frames), HWM 6.7 GB | ~2.3 GB after 30 s |
| Warm restart + load | **OOM-killed** (7 GB) within 2 min | peak 3.0 GB (HWM 4.3 GB), ~2.5 GB under load |
| Steady state after load | — (never got there) | **~2.35 GB** (frame cache 1.5 GB, tile caches ~0.35 GB) |

Same warm restart + load, isolating the malloc settings (with the cache fixes): glibc defaults: peak 4.9 GB, HWM 6.0 GB, steady 4.5 GB (2.2 GB of it free heap); `MALLOC_ARENA_MAX=2`: peak 4.0 GB, HWM 4.6 GB, steady 3.4 GB; plus `malloc_trim`: steady 2.8 GB after the first trim; plus `MALLOC_MMAP_THRESHOLD_=1MB`: steady 2.3 GB, free heap ~0.1 GB. The fixed mmap threshold cost ~5–10 % of tile throughput under saturating load (2 vCPU); frame builds were unchanged (~11 s per frame).

Budget on an active day (calculated, not yet measured at 3072): frame cache ≤ 3.0 GB + tile caches ≤ 0.55 GB + runtime ~0.3 GB ≈ 3.9 GB steady; refresh builds, product decodes and nowcast motion add 1.5–2 GB transient, so peaks stay around 6 GB, ~4 GB below the container cap. (Cross-check: the measured high-water mark under load, 4.3 GB at 1536, plus 1.5 GB = 5.8 GB.) A 2D frame was ~60 MB on 2026-12-14 and ~87 MB on 2026-12-24 (30 frames ≈ 2.6 GB); if days get heavier, raise `TILT_CACHE_MB` only while peak + headroom stays under the 10 GB cap.

Check on the VM: `sudo docker stats --no-stream`; OOM history: `sudo dmesg -T | grep -i "killed process"` and `sudo docker inspect weather-app-1 --format '{{.State.OOMKilled}} {{.RestartCount}}'`.

### Swap

The 4 GB swapfile is a safety net for the host (the container itself gets no swap). The VM ships with none. To recreate it (e.g. on a fresh VM):

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

History: on the original `e2-medium` (4 GB, no swap) the seed peaked at ~3.4 GB and was OOM-killed in a restart loop; then `e2-standard-2` (8 GB) + swap, until the growth above (33 levels, products) OOM-killed it at 6.7 GB; now `e2-highmem-2` (16 GB) plus the fixes above.

> **Notes:**
> - `deploy.sh` defaults `MACHINE_TYPE="e2-standard-2"`, but that value is only consumed by `cmd_setup` when first creating the VM. For an existing VM the machine type is changed in place via `gcloud compute instances set-machine-type` (stop → set-machine-type → start) and is not managed by `deploy.sh`.
> - `setup` does **not** create the swapfile — run the swap commands above manually on a fresh VM.

## Cost

The VM is now an `e2-highmem-2`, which costs more than the former `e2-standard-2` (~$50/month running continuously; ~$25 for the `e2-medium` before that): check current GCE pricing. Use `./deploy.sh stop` to stop the VM when not needed (no compute charges while stopped; the static IP incurs a small charge of ~$7/month when not attached to a running VM).

## Monitoring

Backend errors, traces and logs go to Sentry project `somefamilies/wx-server` (`backend/observability.py`,
sentry-sdk 3.x). It is off unless `SENTRY_DSN` is set, so **`/opt/weather/.env` on the VM needs `SENTRY_DSN`**
(project settings → Client Keys; not committed). `SENTRY_ENVIRONMENT` defaults to `production` (`development` with
`DEV_MODE=1`); the release is `SENTRY_RELEASE` or `GIT_SHA`, which `cloudbuild.yaml` bakes into the image as the
short commit sha (late `ARG`, so the layer cache is unaffected).

- Errors: unhandled exceptions and HTTP 5xx (FastAPI integration default is 500-599; 4xx and upstream 404s are not
  reported). `logger.exception` / `ERROR` records become issues, which covers the push poller, forecast-log poller,
  periodic refresh and seeding (they all catch and log).
- API keys: redacted in every log record and Sentry event (`install_log_redaction` / `redact`).
- Logs: `WARNING` and above are sent as Sentry logs; `INFO` is only a breadcrumb.
- Traces: development 100%; production 10% of `/api/weather/*`, `/api/alerts/*`, `/api/push/*`,
  `/api/radar/nowcast`, 0% of everything else (radar tiles, `*-raw`, overview, motion, `/api/basemap/*`, static
  files, `/health`).
- No PII: user info, IPs and request bodies are not collected (`data_collection`).
- The pollers are interval loops, not scheduled jobs; Sentry Cron Monitors could watch them (check-in per
  successful poll) but are not set up.

## Troubleshooting

**App not responding after deploy:**
On startup the app seeds its MRMS cache from S3: about 3 minutes for a fresh 60 frames, much less on a restart. Check logs with `./deploy.sh logs`.

**Site loads slowly/then stops, or `status` shows only the caddy container:**
The app container was likely OOM-killed and is down (Caddy stays up, so the site returns 502 with no backend). Confirm with `sudo docker inspect weather-app-1 --format '{{.State.OOMKilled}} {{.RestartCount}}'` and `sudo dmesg -T | grep -i "killed process"`. See the **Memory & Swap** section. The container is capped at 10 GB and restarts itself after an OOM kill (`RestartCount` goes up); if it recurs, check `docker stats` against the budgets there and lower `TILT_CACHE_MB`.

**Docker/git permission denied:**
With the service account key, commands are automatically prefixed with `sudo`; without it they are not (see Auth flow). If SSHing manually, your user needs to be in the docker group: `sudo usermod -aG docker $USER` (then re-login).

**TLS certificate issues:**
Caddy manages certificates automatically. If something goes wrong, check Caddy logs: `./deploy.sh ssh` then `sudo docker logs weather-caddy-1`.

**Disk space:**
The MRMS cache is bounded by the pipeline's rolling eviction (frame grids 3 hours, raw GRIB2 1 hour) and 60-frame cap. It scales with the weather. Quiet day: ~170 MB of grids plus ~330 MB of raw GRIB2 in steady state. Active day (measured 2026-12-14; matches the VM's 1.1 GB `tilt_grids` / 1.4 GB `raw` that day): ~18 MB of grids per frame (60 frames ≈ 1.1 GB) plus ~50 MB of raw GRIB2 per frame (33 levels ~45 MB, products ~4.5 MB; 1 hour ≈ 30 frames ≈ 1.5 GB), so ~2.6 GB, and up to ~4.5 GB in the first hour after a full 60-frame seed (raw retention is by file mtime). The 33-level volumes (`volume.bin`, newest 32 frames) add about as much as 32 frames of raw level files: 0.3 GB on a quiet day, an expected ~1.4 GB on an active one (not yet measured). The 20 GB boot disk has room for this. Check with `./deploy.sh ssh` then `du -sh /opt/weather/data/`.

**Regenerating the service account key:**
See the "Service Account" section above. After generating a new `.gcp-key.json`, no other changes are needed.

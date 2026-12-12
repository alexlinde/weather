# Cloud Deployment — Google Cloud Platform

## Overview

The weather radar app runs on a single GCE (Google Compute Engine) VM with Docker Compose. Caddy handles TLS termination and reverse proxies to the FastAPI app container. All deployment is managed through `deploy.sh`.

```
┌─────────────────────────────────────────────────────────┐
│  GCE VM: weather-radar (e2-standard-2, us-east4-c)     │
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
| Machine Type | `e2-standard-2` (2 vCPU, 8 GB RAM) |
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
1. Authenticates via the service account key
2. SSHs into the VM and runs `git pull` in `/opt/weather/`
3. Runs `docker compose -f docker-compose.prod.yml up -d --build` to rebuild the image and restart the app container
4. Stops with an error if the build fails (the old container keeps running), then prunes dangling images and
   trims the Docker build cache to 2 GB (`docker builder prune --keep-storage 2GB`) and prints the disk usage
5. Waits 5 seconds and checks `/health`

Disk: the VM has a 20 GB disk. Docker build cache grows with every build (it reached 5.9 GB and filled the disk on
2026-12-12, silently failing a build while the old container kept serving). `docker builder prune -f` is always
safe (cache only). Each build adds ~1.7 GB of cache, so an age filter (72 h) still filled the disk on busy deploy
days; deploy.sh caps it by size instead.
The systemd journal is capped at 200 MB (`/etc/systemd/journald.conf.d/size.conf`: `SystemMaxUse=200M`, set
2026-12-12; it had grown to 1.2 GB). Steady state is about 13 GB used of 20 GB. A manual deploy must check the build's exit status, not just pipe it through `tail`.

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

The `data/` directory persists across container rebuilds since it's a bind mount. It contains the MRMS radar cache (`raw/{level}/` GRIB2 for all 33 levels, kept 1 hour, plus `tilt_grids/` decoded frames; a few hundred MB, see Disk space). Push alert state (registered devices and sent-alert records) lives in `data/push/{devices,sent}.json`, so it survives rebuilds; deleting `data/` unregisters every device. On a fresh deploy the app re-seeds from S3; on a restart it warms from the existing disk cache.

## Push alerts and nowcast

- Push: a 60 s poller in the app container sends via Expo push (`PUSH_POLLER=0` disables it). Set `PUSH_TIME_SENSITIVE=1` only after the iOS app has the time-sensitive notifications entitlement. Push needs an EAS device build; see `CLAUDE.md`.
- Nowcast: the first request after each new radar frame builds motion fields (four dense CONUS composites, ~400 MB transient) under a pipeline decode slot, so it shares the decode memory budget with the pipeline. Count this against the VM memory (see Memory & Swap).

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

The app's startup seed is the memory high-water mark. Seeding 60 frames builds the sparse in-memory frame cache (`TILT_CACHE_SIZE`, default 30 frames, ~19 MB per frame: 8 display levels plus the composite) while also decoding 33 levels per frame, pre-rendering z4 composite tiles, computing motion fields, and running virtual-volume advection. Each GRIB2 decode allocates a transient dense 3500×7000 array (~450 MB RSS peak per decode), so decodes are capped at 3 concurrent (`DECODE_CONCURRENCY`); downloads run 8-wide.

On the original `e2-medium` (4 GB, no swap) this peaked at ~3.4 GB RSS and the kernel OOM-killer repeatedly killed `uvicorn` (exit 137) mid-seed, leaving Caddy up but the backend dead in a restart loop. Two changes fixed this:

1. **Upgraded to `e2-standard-2` (8 GB RAM).** Post-seed steady state is ~2.4 GB used, leaving ~5 GB headroom.
2. **Added a 4 GB swapfile** as a safety net (`/swapfile`, persisted in `/etc/fstab`). The VM ships with zero swap by default, so any spike above physical RAM was an instant kill with nothing to fall back on.

To recreate the swapfile (e.g. on a fresh VM):

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Diagnosing an OOM kill: `sudo dmesg -T | grep -i "killed process"` shows the kernel OOM events; `sudo docker inspect weather-app-1 --format '{{.State.OOMKilled}} {{.RestartCount}}'` confirms the container was OOM-killed.

Current figures for the 33-level pipeline (see `MRMS.md`), measured locally on 2026-12-08, not on the VM:

- Server RSS ~566 MB steady state; peak build RSS ~1.5 GB with 3 concurrent decodes (was ~2.6 GB with 8).
- **MRMS product sync** (MESH, VIL, echo tops, rotation, QPE; see `MRMS.md` → *Products*) adds a transient **~1.5–2 GB peak** during the 0.005° rotation decodes (it holds every decode slot; measured locally: 1.74 GB peak building frames, 2.22 GB while attaching products) and ~22 MB per cached frame (plus 2.0 MB disk and ~2.3 MB raw cache per frame). Re-check RSS on the VM after deploying (`sudo docker stats --no-stream`, OOM check below); if it OOMs, lower `TILT_CACHE_SIZE` or give the VM more RAM.
- ~19 MB RAM per cached frame on a quiet frame, 66 MB measured on an active day (2026-12-09), 30 frames max.
- Disk: ~2.8 MB per frame of grids, plus raw GRIB2 (33 level dirs under `data/raw/`, ~11 MB per frame) kept 1 hour: ~330 MB steady, ~650 MB in the first hour after a full 60-frame seed.

The OOM history above (3.4 GB peak) was on the older 8-decode pipeline; re-check on the VM after the first deploy.
>
> **Notes:**
> - `deploy.sh` defaults `MACHINE_TYPE="e2-standard-2"`, but that value is only consumed by `cmd_setup` when first creating the VM. For an existing VM the machine type is changed in place via `gcloud compute instances set-machine-type` (stop → set-machine-type → start) and is not managed by `deploy.sh`.
> - `setup` does **not** create the swapfile — run the swap commands above manually on a fresh VM.

## Cost

The `e2-standard-2` VM in `us-east4-c` costs approximately $50/month when running continuously (up from ~$25 for the former `e2-medium`). Use `./deploy.sh stop` to stop the VM when not needed (no compute charges while stopped; the static IP incurs a small charge of ~$7/month when not attached to a running VM).

## Troubleshooting

**App not responding after deploy:**
On startup the app seeds its MRMS cache from S3: about 3 minutes for a fresh 60 frames, much less on a restart. Check logs with `./deploy.sh logs`.

**Site loads slowly/then stops, or `status` shows only the caddy container:**
The app container was likely OOM-killed and is down (Caddy stays up, so the site returns 502 with no backend). Confirm with `sudo docker inspect weather-app-1 --format '{{.State.OOMKilled}} {{.RestartCount}}'` and `sudo dmesg -T | grep -i "killed process"`. See the **Memory & Swap** section. With the `e2-standard-2` + swapfile this should no longer happen; if it recurs, the seed's transient allocation has grown and the VM may need more RAM or reduced seed concurrency.

**Docker/git permission denied:**
With the service account key, commands are automatically prefixed with `sudo`; without it they are not (see Auth flow). If SSHing manually, your user needs to be in the docker group: `sudo usermod -aG docker $USER` (then re-login).

**TLS certificate issues:**
Caddy manages certificates automatically. If something goes wrong, check Caddy logs: `./deploy.sh ssh` then `sudo docker logs weather-caddy-1`.

**Disk space:**
The MRMS cache is bounded by the pipeline's rolling eviction (frame grids 3 hours, raw GRIB2 1 hour) and 60-frame cap. Expect ~170 MB of grids plus ~330 MB of raw GRIB2 in steady state (~650 MB in the first hour after a full seed), so typically under 1 GB. Check with `./deploy.sh ssh` then `du -sh /opt/weather/data/`.

**Regenerating the service account key:**
See the "Service Account" section above. After generating a new `.gcp-key.json`, no other changes are needed.

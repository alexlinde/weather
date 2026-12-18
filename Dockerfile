## Stage 1: build the Expo web export (react-native-web) into a static bundle
FROM node:26-slim AS web
# Node 25+ no longer bundles corepack; install the pnpm pinned in package.json#packageManager.
RUN npm install -g pnpm@11.29.0
WORKDIR /build

# Install workspace deps (manifests first for layer caching).
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/mobile/package.json apps/mobile/package.json
RUN pnpm install --frozen-lockfile

# Copy sources and export the web app. The web bundle resolves the backend at
# its own origin (see shared/lib/constants.ts), so no API URL is baked in.
# GIT_SHA (cloudbuild.yaml) is shown in Settings' version footer (EXPO_PUBLIC_GIT_SHA); a new sha
# re-runs the export even for backend-only commits.
COPY packages/ packages/
COPY apps/ apps/
ARG GIT_SHA=
RUN EXPO_PUBLIC_GIT_SHA=${GIT_SHA} pnpm --filter mobile exec expo export --platform web --output-dir /build/web-export

## Stage 2: Python runtime serving the API + the web export
FROM python:3.15-slim
WORKDIR /app

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ backend/
COPY --from=web /build/web-export/ backend/web/

ENV DATA_DIR=/data
# glibc malloc: two arenas instead of 8 per core, and every allocation >= 1 MB
# gets its own mmap (returned to the OS on free). Otherwise the many decode /
# tile threads keep GBs of freed numpy buffers in their arenas and RSS ratchets
# up (measured: docs/CLOUD.md, Memory & Swap).
ENV MALLOC_ARENA_MAX=2 \
    MALLOC_MMAP_THRESHOLD_=1048576

# Commit sha as the Sentry release (cloudbuild.yaml passes the short sha). Declared last so a new sha
# only invalidates this tiny layer, not the dependency installs or the web export above.
ARG GIT_SHA=
ENV GIT_SHA=${GIT_SHA}

EXPOSE 8080

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8080"]

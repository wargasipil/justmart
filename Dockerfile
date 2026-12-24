# Justmart — single self-contained image.
# Multi-stage: build the two SPAs, embed them + migrations into one Go binary,
# ship a small final image. The binary serves the UI (frontend_v2 at /, the old
# screens at /lama while web.legacy_ui / JUSTMART_LEGACY_UI is on) + /api on one
# port and runs goose migrations on boot.

# --- Stage 1: build the React SPAs (= Makefile embed-web) ---------------------
FROM node:20-alpine AS web
WORKDIR /app
# frontend/ first: frontend_v2 compiles its generated clients from
# frontend/src/gen (the @gen alias), resolved from frontend/node_modules.
COPY frontend/package.json frontend/package-lock.json ./frontend/
COPY frontend_v2/package.json frontend_v2/package-lock.json ./frontend_v2/
COPY user_manual/package.json user_manual/package-lock.json ./user_manual/
RUN cd frontend && npm ci && cd ../frontend_v2 && npm ci && cd ../user_manual && npm ci
COPY frontend/ ./frontend/
COPY frontend_v2/ ./frontend_v2/
COPY user_manual/ ./user_manual/
# The user manual (served at /manual) reads the app's glossary from
# frontend/src/locales, so it builds after frontend/ is in place.
RUN cd frontend_v2 && npm run build && cd ../frontend && npm run build:lama && cd ../user_manual && npm run build

# --- Stage 2: build the Go binary (SPA + migrations embedded) -----------------
FROM golang:1.26 AS build
# The version stamped into the binary (-X main.version), like the Makefile's
# VERSION and the Windows build scripts' -AppVersion: Pengaturan > Pembaruan and
# the pre-upgrade backup's label ("Sebelum pembaruan v1.7.0 -> v2.0.0") read it.
# `docker build --build-arg JUSTMART_VERSION=2.0.0 .`; unset = "dev".
ARG JUSTMART_VERSION=dev
WORKDIR /src
COPY backend/ ./backend/
# Drop the real SPA builds into the embed dirs (overlay the committed stubs).
COPY --from=web /app/frontend_v2/dist/ ./backend/internal/web/dist/
COPY --from=web /app/frontend/dist-lama/ ./backend/internal/web/dist_lama/
COPY --from=web /app/user_manual/dist/ ./backend/internal/web/dist_manual/
# No separate `go mod download` layer: a bare download fetches EVERY module in
# go.mod, including github.com/wargasipil/getresolved_license — a PRIVATE module
# only the `-tags license` portable flavor links. Builders with no GitHub
# credentials (Fly's remote builder, CI) fail on it. `go build` fetches only what
# cmd/server imports; the cache mounts keep modules + build cache across builds.
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    cd backend && CGO_ENABLED=0 GOOS=linux go build -ldflags "-s -w -X main.version=${JUSTMART_VERSION}" -o /out/justmart ./cmd/server

# --- Stage 3: minimal runtime ------------------------------------------------
# Switched from distroless/static to debian:bookworm-slim so we can install
# postgresql-client — BackupService subprocesses `pg_dump` to write
# /var/lib/justmart/backups/backup_<ts>/database.sql.gz. Cost: ~80 MB heavier
# image, no longer "distroless"; in exchange the in-app Create-backup feature
# works server-side without a separate sidecar.
FROM debian:bookworm-slim
# postgresql-client-18 from the PostgreSQL apt repo (PGDG), NOT bookworm's own
# postgresql-client (15): pg_dump refuses a server newer than itself ("server
# version mismatch"), and docker-compose.prod.yml runs postgres:18. The boot's
# pre-upgrade backup (internal/upgrade) needs a working pg_dump + psql: without
# them a new release refuses to migrate. Keep this major >= the compose server's.
RUN apt-get update \
 && apt-get install --no-install-recommends -y ca-certificates curl tzdata \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install --no-install-recommends -y postgresql-client-18 \
 && apt-get purge -y --auto-remove curl \
 && rm -rf /var/lib/apt/lists/*
# Run as a non-root user (mirrors the distroless `nonroot` posture).
RUN groupadd --system --gid 65532 justmart \
 && useradd  --system --uid 65532 --gid 65532 --home /app justmart \
 && mkdir -p /app /var/lib/justmart/backups \
 && chown -R justmart:justmart /app /var/lib/justmart
WORKDIR /app
COPY --from=build /out/justmart /app/justmart
COPY config.docker.yaml /app/config.yaml
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh
ENV JUSTMART_CONFIG=/app/config.yaml
# Default shop timezone for the "today" boundary; override in compose if needed.
ENV TZ=Asia/Jakarta
EXPOSE 8080
# NOTE: we intentionally do NOT set `USER` here. The entrypoint starts as root
# only to chown mounted volumes (Fly/Docker mount them root-owned), then drops
# to uid 65532 via setpriv before exec'ing the server. Net effect is the same
# non-root runtime as before — see docker-entrypoint.sh.
ENTRYPOINT ["/app/docker-entrypoint.sh"]

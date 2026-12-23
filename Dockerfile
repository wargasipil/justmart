# Justmart — single self-contained image.
# Multi-stage: build the SPA, embed it + migrations into one Go binary, ship a
# tiny final image. The binary serves the UI + /api on one port and runs goose
# migrations on boot.

# --- Stage 1: build the React SPA --------------------------------------------
FROM node:20-alpine AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- Stage 2: build the Go binary (SPA + migrations embedded) -----------------
FROM golang:1.26 AS build
WORKDIR /src
COPY backend/ ./backend/
# Drop the real SPA build into the embed dir (overlays the committed stub).
COPY --from=web /app/frontend/dist/ ./backend/internal/web/dist/
# No separate `go mod download` layer: a bare download fetches EVERY module in
# go.mod, including github.com/wargasipil/getresolved_license — a PRIVATE module
# only the `-tags license` portable flavor links. Builders with no GitHub
# credentials (Fly's remote builder, CI) fail on it. `go build` fetches only what
# cmd/server imports; the cache mounts keep modules + build cache across builds.
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    cd backend && CGO_ENABLED=0 GOOS=linux go build -ldflags "-s -w" -o /out/justmart ./cmd/server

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

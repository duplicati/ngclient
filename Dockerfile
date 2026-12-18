# syntax=docker/dockerfile:1

FROM oven/bun:1.4.5 AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY patches/ ./patches/
RUN --mount=type=cache,target=/root/.bun/install/cache,sharing=locked \
    bun install --frozen-lockfile

COPY . .

ARG WS_URL=wss://localhost:8080
# Comma separated console origins that may frame the interface; empty keeps the ones in the environment files
ARG CONSOLE_ORIGINS=
ARG BUILD_ENV=dev
# Kaniko (used by the App Platform build) does not support heredocs in RUN,
# so keep this step a single shell command.
RUN --mount=type=cache,target=/app/.angular/cache,sharing=locked \
    bun scripts/set-ws-url.ts && \
    if [ "$BUILD_ENV" = prod ]; then \
      bun run build:prod; \
    else \
      bun run build:dev; \
    fi

# Export the Angular output for use by a web server or another image.
FROM scratch AS artifacts
COPY --from=build /app/dist/ngclient/ /app/dist/ngclient/

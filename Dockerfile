# syntax=docker/dockerfile:1

FROM oven/bun:1.4.5 AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY patches/ ./patches/
RUN --mount=type=cache,target=/root/.bun/install/cache,sharing=locked \
    bun install --frozen-lockfile

COPY . .

ARG WS_URL=wss://localhost:8080
ARG BUILD_ENV=dev
RUN --mount=type=cache,target=/app/.angular/cache,sharing=locked <<'BUILD'
set -eu
bun - <<'JS'
const value = JSON.stringify(Bun.env.WS_URL ?? '');
for (const file of ['environment.ts', 'environment.prod.ts']) {
  const path = `projects/ngclient/src/environments/${file}`;
  const source = await Bun.file(path).text();
  await Bun.write(path, source.replace("'${WS_URL}'", () => value));
}
JS
if [ "$BUILD_ENV" = prod ]; then
  bun run build:prod
else
  bun run build:dev
fi
BUILD

# Export the Angular output for use by a web server or another image.
FROM scratch AS artifacts
COPY --from=build /app/dist/ngclient/ /app/dist/ngclient/

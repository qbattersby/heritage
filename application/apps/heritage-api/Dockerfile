# Modified 2026-12-29. AGPL-3.0-only. Build from the verified workspace, with no service credentials.
FROM node:22-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75 AS production-base
RUN apk upgrade --no-cache && apk add --no-cache openssl ca-certificates

FROM production-base AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@12.23.0
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/heritage-api/package.json apps/heritage-api/
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heritage-api install --ignore-scripts --frozen-lockfile

FROM dependencies AS build
COPY apps/heritage-api apps/heritage-api
RUN DATABASE_URL=postgresql://localhost:1/unused pnpm --filter heritage-api exec prisma generate \
 && pnpm --filter heritage-api build \
 && cp apps/heritage-api/tree-read.cjs apps/heritage-api/dist/tree-read.cjs
FROM build AS packaged
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heritage-api --prod --legacy deploy /prod \
 && test -s /prod/dist/tree-read.cjs

# The installer retains this image for future starts. Keep the API compiler,
# source, pnpm store and intermediate layers out of the migration container.
FROM base AS migration-tools
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/heritage-migrate/package.json apps/heritage-migrate/
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heritage-migrate install --prod --no-optional --ignore-scripts --frozen-lockfile
WORKDIR /app/apps/heritage-migrate
COPY apps/heritage-api/prisma ./prisma
COPY apps/heritage-api/prisma.config.ts ./
# Fetch the platform engine during the build. Migrations run on an internal network.
RUN DATABASE_URL=postgresql://localhost:1/unused node node_modules/prisma/build/index.js version

FROM production-base AS stripped-node
# Remove bundled npm/npx from both final node stages; Prisma and the app run via node directly.
RUN test -d /usr/local/lib/node_modules/npm \
 && test -e /usr/local/bin/npm \
 && test -e /usr/local/bin/npx \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
 && test ! -e /usr/local/lib/node_modules/npm \
 && test ! -e /usr/local/bin/npm \
 && test ! -e /usr/local/bin/npx \
 && ! command -v npm >/dev/null 2>&1 \
 && ! command -v npx >/dev/null 2>&1 \
 && command -v node >/dev/null 2>&1

FROM stripped-node AS migrate
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=migration-tools /app/node_modules /app/node_modules
COPY --from=migration-tools /app/apps/heritage-migrate /app/apps/heritage-migrate
WORKDIR /app/apps/heritage-migrate
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM stripped-node AS runtime
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production
WORKDIR /prod
COPY --from=packaged /prod .
COPY --chmod=644 LICENSE ./LICENSE
RUN mkdir -p data/media && chown node:node data/media \
 && rm -f schema.gql && ln -s /tmp/schema.gql schema.gql \
 && node -e 'require("./dist/app.module");require("./dist/tree-read.cjs");require("node:module").createRequire(require.resolve("@prisma/adapter-pg"))("pg")'
USER node
EXPOSE 3000
CMD ["node","dist/tree-read.cjs"]

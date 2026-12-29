# Modified 2026-12-29. AGPL-3.0-only. Build from the verified workspace, with no service credentials.
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@12.23.0
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/heirloom-api/package.json apps/heirloom-api/
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heirloom-api install --ignore-scripts --frozen-lockfile

FROM dependencies AS build
COPY apps/heirloom-api apps/heirloom-api
RUN DATABASE_URL=postgresql://localhost:1/unused pnpm --filter heirloom-api exec prisma generate \
 && pnpm --filter heirloom-api build \
 && cp apps/heirloom-api/tree-read.cjs apps/heirloom-api/dist/tree-read.cjs
FROM build AS packaged
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heirloom-api --prod --legacy deploy /prod \
 && test -s /prod/dist/tree-read.cjs

FROM build AS migrate
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app/apps/heirloom-api
RUN chmod -R a+rX prisma && chmod a+r prisma.config.ts package.json
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runtime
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

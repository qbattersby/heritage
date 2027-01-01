# Modified 2026-12-30. AGPL-3.0-only. Standalone and household images use the same recipe.
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@12.23.0
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/heirloom-app/package.json apps/heirloom-app/
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heirloom-app install --ignore-scripts --frozen-lockfile

FROM dependencies AS build
COPY apps/heirloom-app apps/heirloom-app
COPY apps/heirloom-api/schema.gql apps/heirloom-api/schema.gql
ARG PUBLIC_URL=""
ENV PUBLIC_URL=$PUBLIC_URL
RUN pnpm --filter heirloom-app build
# Keep the uncompressed inputs for clients that request identity encoding.
RUN node -e 'const fs = require("node:fs"), { gzipSync } = require("node:zlib"); \
    const dir = "apps/heirloom-app/dist/assets/"; \
    for (const name of fs.readdirSync(dir)) { \
      if (!/^[^/]+-[a-zA-Z0-9_-]{8}[.](?:js|css)$/.test(name)) continue; \
      const bytes = fs.readFileSync(dir + name); \
      const compressed = gzipSync(bytes, { level: 9 }); \
      if (compressed.length < bytes.length) fs.writeFileSync(dir + name + ".gz", compressed); \
    }'

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS runtime
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --chmod=644 apps/heirloom-app/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 apps/heirloom-app/local-entry.sh /docker-entrypoint.d/40-local-entry.sh
COPY --from=build /app/apps/heirloom-app/dist /usr/share/nginx/html
COPY --chmod=644 LICENSE /usr/share/nginx/html/LICENSE
COPY --chmod=644 heritage-source.tar.gz /usr/share/nginx/html/heritage-source.tar.gz
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]

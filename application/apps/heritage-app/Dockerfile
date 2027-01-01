# Modified 2026-12-30. AGPL-3.0-only. Standalone and household images use the same recipe.
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@12.23.0
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/heritage-app/package.json apps/heritage-app/
RUN --mount=type=cache,id=family-pnpm,target=/pnpm/store \
    pnpm --filter heritage-app install --ignore-scripts --frozen-lockfile

FROM dependencies AS build
COPY apps/heritage-app apps/heritage-app
COPY apps/heritage-api/schema.gql apps/heritage-api/schema.gql
ARG PUBLIC_URL=""
ENV PUBLIC_URL=$PUBLIC_URL
RUN pnpm --filter heritage-app build
# Keep the uncompressed inputs for clients that request identity encoding.
RUN node -e 'const fs = require("node:fs"), { gzipSync } = require("node:zlib"); \
    const dir = "apps/heritage-app/dist/assets/"; \
    for (const name of fs.readdirSync(dir)) { \
      if (!/^[^/]+-[a-zA-Z0-9_-]{8}[.](?:js|css)$/.test(name)) continue; \
      const bytes = fs.readFileSync(dir + name); \
      const compressed = gzipSync(bytes, { level: 9 }); \
      if (compressed.length < bytes.length) fs.writeFileSync(dir + name + ".gz", compressed); \
    }'

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS runtime
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
# Upgrade Alpine nginx and packages as root, keeping the unprivileged config.
USER root
RUN cp /etc/nginx/nginx.conf /tmp/nginx.conf.orig \
 && apk del --no-network nginx-module-geoip nginx-module-image-filter nginx-module-njs nginx-module-xslt nginx \
 && apk upgrade --no-cache \
 && apk add --no-cache 'nginx>=1.30.9' \
 && cp /tmp/nginx.conf.orig /etc/nginx/nginx.conf \
 && rm -f /tmp/nginx.conf.orig /etc/nginx/nginx.conf.apk-new \
 && mkdir -p /etc/nginx/conf.d /var/log/nginx \
 && ln -sf /dev/stdout /var/log/nginx/access.log \
 && ln -sf /dev/stderr /var/log/nginx/error.log \
 && test -d /etc/nginx/conf.d \
 && test "$(readlink /var/log/nginx/access.log)" = /dev/stdout \
 && test "$(readlink /var/log/nginx/error.log)" = /dev/stderr \
 && grep -Eq '^[[:space:]]*pid[[:space:]]+/tmp/' /etc/nginx/nginx.conf \
 && grep -Eq '^[[:space:]]*client_body_temp_path[[:space:]]+/tmp/' /etc/nginx/nginx.conf \
 && grep -Eq '^[[:space:]]*proxy_temp_path[[:space:]]+/tmp/' /etc/nginx/nginx.conf \
 && grep -Eq '^[[:space:]]*fastcgi_temp_path[[:space:]]+/tmp/' /etc/nginx/nginx.conf \
 && grep -Eq '^[[:space:]]*uwsgi_temp_path[[:space:]]+/tmp/' /etc/nginx/nginx.conf \
 && grep -Eq '^[[:space:]]*scgi_temp_path[[:space:]]+/tmp/' /etc/nginx/nginx.conf \
 && grep -Eq '^[[:space:]]*include[[:space:]]+/etc/nginx/conf\.d/\*\.conf;' /etc/nginx/nginx.conf
USER 101:101
COPY --chmod=644 apps/heritage-app/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 apps/heritage-app/local-entry.sh /docker-entrypoint.d/40-local-entry.sh
COPY --from=build /app/apps/heritage-app/dist /usr/share/nginx/html
COPY --chmod=644 LICENSE /usr/share/nginx/html/LICENSE
COPY --chmod=644 heritage-source.tar.gz /usr/share/nginx/html/heritage-source.tar.gz
RUN test "$(id -u)" = 101 && test "$(id -g)" = 101 && nginx -t
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]

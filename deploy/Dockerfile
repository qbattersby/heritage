# Keep the upstream database image pinned. Only add the schema owner initialization.
FROM postgres:18.7-trixie@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc
COPY --chmod=755 init-db.sh /docker-entrypoint-initdb.d/01-heritage.sh

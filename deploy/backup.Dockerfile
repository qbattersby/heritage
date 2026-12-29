# Heritage. Modified 2026-12-29. AGPL-3.0-only.
# Match the database's pg_dump version. This service never runs a database.
FROM postgres:18.7-trixie@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-psycopg \
 && rm -rf /var/lib/apt/lists/* \
 && install -m 0700 -o 1000 -g 1000 -d /backups
WORKDIR /worker
COPY --chmod=644 backup_service.py archives.py release.py heritage-source.tar.gz ./
RUN python3 -IB -c 'import psycopg'
USER 1000:1000
ENTRYPOINT ["python3", "-IB", "/worker/backup_service.py"]

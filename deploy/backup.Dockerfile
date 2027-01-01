# Heritage. Modified 2026-12-29. AGPL-3.0-only.
# Match the database's pg_dump version. This service never runs a database.
FROM postgres:18.7-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df
RUN apk upgrade --no-cache \
 && apk add --no-cache python3 py3-psycopg \
 && rm -rf /var/cache/apk/* \
 && mkdir -p /backups \
 && chown 1000:1000 /backups \
 && chmod 0700 /backups
WORKDIR /worker
COPY --chmod=644 backup_service.py archives.py release.py heritage-source.tar.gz ./
RUN python3 -IB -c 'import psycopg'
RUN test -e /usr/local/bin/gosu \
 && rm -f /usr/local/bin/gosu \
 && test ! -e /usr/local/bin/gosu \
 && ! command -v gosu
USER 1000:1000
ENTRYPOINT ["python3", "-IB", "/worker/backup_service.py"]

# Heritage. Modified 2027-01-01. AGPL-3.0-only.
# Keep the upstream Alpine database image pinned. Install su-exec, guard existing clusters, and remove gosu.
FROM postgres:18.7-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df
LABEL org.heritage.database-runtime="alpine-pg18-v1"
ENV PGDATA=/var/lib/postgresql/18/docker
COPY --chmod=755 init-db.sh /docker-entrypoint-initdb.d/01-heritage.sh

# Install su-exec with signed apk. Replace the single upstream gosu step-down,
# fail closed before upstream chown for foreign clusters, and remove gosu.
RUN set -eux; \
    apk upgrade --no-cache && apk add --no-cache su-exec || exit 1; \
    command -v su-exec >/dev/null; \
    command -v bash >/dev/null; \
    test "$(id -u postgres)" = 70; \
    test "$(id -g postgres)" = 70; \
    test "$(awk -F: '$1 == "postgres" { print $3 }' /etc/group)" = 70; \
    test "$PGDATA" = /var/lib/postgresql/18/docker; \
    entry=/usr/local/bin/docker-entrypoint.sh; \
    test -x "$entry"; \
    test "$(head -n 1 "$entry")" = '#!/usr/bin/env bash'; \
    test "$(grep -cE '^[[:space:]]*exec gosu postgres "\$BASH_SOURCE" "\$@"$' "$entry")" -eq 1; \
    sed -i -E 's|^([[:space:]]*)exec gosu postgres "\$BASH_SOURCE" "\$@"$|\1exec su-exec postgres "$BASH_SOURCE" "$@"|' "$entry"; \
    test "$(grep -cE '^[[:space:]]*exec su-exec postgres "\$BASH_SOURCE" "\$@"$' "$entry")" -eq 1; \
    test "$(grep -Fc 'gosu' "$entry")" -eq 0; \
    bash -n "$entry"; \
    test -e /usr/local/bin/gosu; \
    rm -f /usr/local/bin/gosu; \
    test ! -e /usr/local/bin/gosu; \
    if command -v gosu >/dev/null; then exit 1; fi; \
    mv "$entry" /usr/local/bin/docker-entrypoint.upstream.sh; \
    printf '%s\n' \
        '#!/usr/bin/env bash' \
        'set -Eeuo pipefail' \
        'pgdata="${PGDATA:-/var/lib/postgresql/18/docker}"' \
        'if [ "$pgdata" != "/var/lib/postgresql/18/docker" ] || [ -L /var/lib/postgresql ] || [ -L /var/lib/postgresql/18 ] || [ -L "$pgdata" ]; then' \
        '    echo "Heritage database runtime refuses unexpected or linked PGDATA" >&2' \
        '    exit 1' \
        'fi' \
        'if [ -e "$pgdata" ] && [ ! -d "$pgdata" ]; then' \
        '    echo "Heritage database runtime refuses non-directory PGDATA" >&2' \
        '    exit 1' \
        'fi' \
        'if [ -d "$pgdata" ]; then' \
        '    if [ "$(stat -c %u:%g "$pgdata")" != "70:70" ]; then' \
        '        echo "Heritage database runtime refuses existing PGDATA not owned 70:70; not converting existing cluster" >&2' \
        '        exit 1' \
        '    fi' \
        '    nonempty="$(find "$pgdata" -mindepth 1 -maxdepth 1 -print)"' \
        '    if [ -n "$nonempty" ]; then' \
        '        mismatch="$(find "$pgdata" \( ! -user postgres -o ! -group postgres \) -print)"' \
        '        if [ -n "$mismatch" ]; then' \
        '            echo "Heritage database runtime refuses existing files not owned 70:70; not converting existing cluster" >&2' \
        '            exit 1' \
        '        fi' \
        '        if [ -L "$pgdata/.heritage-database-runtime" ] || [ ! -f "$pgdata/.heritage-database-runtime" ] || [ -L "$pgdata/PG_VERSION" ] || [ ! -f "$pgdata/PG_VERSION" ]; then' \
        '            echo "Heritage database runtime refuses linked, missing or non-regular cluster marker or PG_VERSION" >&2' \
        '            exit 1' \
        '        fi' \
        '        if ! printf "%s\n" "alpine-pg18-v1" | cmp -s - "$pgdata/.heritage-database-runtime" || ! printf "%s\n" "18" | cmp -s - "$pgdata/PG_VERSION"; then' \
        '            echo "Heritage database runtime refuses existing cluster without exact runtime marker and PG_VERSION 18; not converting existing cluster" >&2' \
        '            exit 1' \
        '        fi' \
        '    fi' \
        'fi' \
        'exec /usr/local/bin/docker-entrypoint.upstream.sh "$@"' \
        > "$entry"; \
    chmod 755 "$entry" /usr/local/bin/docker-entrypoint.upstream.sh; \
    sh -n "$entry"; \
    bash -n "$entry"; \
    bash -n /usr/local/bin/docker-entrypoint.upstream.sh; \
    stat -c %u:%g /usr/local/bin >/dev/null; \
    find /usr/local/bin -mindepth 1 -maxdepth 1 -print >/dev/null; \
    find /usr/local/bin \( ! -user postgres -o ! -group postgres \) -print >/dev/null; \
    check=/tmp/heritage-cmp-check; \
    printf '%s\n' 'alpine-pg18-v1' > "$check"; \
    printf '%s\n' 'alpine-pg18-v1' | cmp -s - "$check"; \
    printf '%s\n' '18' > "$check"; \
    printf '%s\n' '18' | cmp -s - "$check"; \
    rm -f "$check"; \
    test -x "$entry"; \
    test -x /usr/local/bin/docker-entrypoint.upstream.sh; \
    marker=/docker-entrypoint-initdb.d/02-heritage-runtime-marker.sh; \
    printf '%s\n' \
        '#!/bin/sh' \
        'set -eu' \
        'umask 077' \
        'chgrp postgres "$PGDATA"' \
        'printf "%s\n" "alpine-pg18-v1" > "$PGDATA/.heritage-database-runtime"' \
        > "$marker"; \
    chmod 755 "$marker"; \
    sh -n "$marker"; \
    test -x /docker-entrypoint-initdb.d/01-heritage.sh; \
    command -v postgres >/dev/null; \
    postgres --version | grep -q ' 18\.7'

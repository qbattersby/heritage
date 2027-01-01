# Keep the upstream database image pinned. Add schema initialization, setpriv step-down, and runtime cleanup.
FROM postgres:18.7-trixie@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc
COPY --chmod=755 init-db.sh /docker-entrypoint-initdb.d/01-heritage.sh

# Replace the single upstream gosu step-down with setpriv, then remove gosu.
# Also purge unused upstream build-only gnupg/dirmngr without updating indexes.
RUN set -eux; \
    entry=/usr/local/bin/docker-entrypoint.sh; \
    test -x "$entry"; \
    command -v setpriv >/dev/null; \
    test "$(id -u postgres)" = 999; \
    test "$(id -g postgres)" = 999; \
    test "$(setpriv --reuid=postgres --regid=postgres --init-groups -- id -u)" = 999; \
    test "$(setpriv --reuid=postgres --regid=postgres --init-groups -- id -g)" = 999; \
    test "$(grep -cE '^[[:space:]]*exec gosu postgres "\$BASH_SOURCE" "\$@"$' "$entry")" -eq 1; \
    sed -i -E 's|^([[:space:]]*)exec gosu postgres "\$BASH_SOURCE" "\$@"$|\1exec setpriv --reuid=postgres --regid=postgres --init-groups -- "$BASH_SOURCE" "$@"|' "$entry"; \
    test "$(grep -cE '^[[:space:]]*exec setpriv --reuid=postgres --regid=postgres --init-groups -- "\$BASH_SOURCE" "\$@"$' "$entry")" -eq 1; \
    test "$(grep -Fc 'gosu' "$entry")" -eq 0; \
    bash -n "$entry"; \
    test -x "$entry"; \
    test -e /usr/local/bin/gosu; \
    rm -f /usr/local/bin/gosu; \
    test ! -e /usr/local/bin/gosu; \
    if command -v gosu >/dev/null; then exit 1; fi; \
    apt-get purge -y --auto-remove gnupg dirmngr; \
    command -v setpriv >/dev/null; \
    test -x /usr/lib/postgresql/18/bin/postgres

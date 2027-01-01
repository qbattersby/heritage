#!/bin/sh
# Only the installer’s local origin can enable the SSH loopback shortcut.
set -eu
origin=${HERITAGE_ORIGIN:-}
port=${origin##*:}
case "$port" in ''|*[!0-9]*) exit 0 ;; esac
[ "$origin" = "http://localhost:$port" ] || exit 0

# The root filesystem is read-only. nginx reads this map from the app's tmpfs.
mkdir -p /tmp/heritage-entry
for path in / /signup /login; do
    printf '"GET:127.0.0.1:%s:%s" "http://localhost:%s%s";\n' "$port" "$path" "$port" "$path"
done > /tmp/heritage-entry/local.map

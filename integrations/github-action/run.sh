#!/bin/sh
set -eu

source_dir=$(cd "$GITHUB_ACTION_PATH/../.." && pwd)
set -- run -p "$AEGIS_PROJECT" -e "$AEGIS_ENVIRONMENT" --ttl "$AEGIS_TTL"
if [ "${AEGIS_DB:-false}" = "true" ]; then
  set -- "$@" --db --db-scope "${AEGIS_DB_SCOPE:-READ_ONLY}"
  if [ -n "${AEGIS_DB_TARGET:-}" ]; then
    set -- "$@" --db-target "$AEGIS_DB_TARGET"
  fi
fi
if [ -n "${AEGIS_HEARTBEAT:-}" ]; then
  set -- "$@" --heartbeat "$AEGIS_HEARTBEAT"
fi

exec "$source_dir/node_modules/.bin/tsx" "$source_dir/packages/cli/src/bin.ts" "$@" -- sh -ec "$AEGIS_COMMAND"

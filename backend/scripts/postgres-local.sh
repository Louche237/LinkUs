#!/usr/bin/env bash
# Démarre, arrête ou interroge le PostgreSQL installé dans l'espace utilisateur.
set -euo pipefail

PG_PREFIX="${PG_PREFIX:-$HOME/.local/pgsql}"
PGDATA="${PGDATA:-$HOME/.local/share/connecte-le-campus/pgdata}"

export PATH="$PG_PREFIX/bin:$PATH"
export LD_LIBRARY_PATH="$PG_PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

if [[ ! -d "$PGDATA" ]]; then
  echo "Aucun cluster dans $PGDATA." >&2
  echo "Le cluster local a été initialisé sur cette machine lors de la mise en place." >&2
  exit 1
fi

case "${1:-status}" in
  start)
    pg_ctl -D "$PGDATA" -l "$PGDATA/server.log" start
    ;;
  stop)
    pg_ctl -D "$PGDATA" stop
    ;;
  status)
    pg_ctl -D "$PGDATA" status
    ;;
  *)
    echo "Usage: $0 start|stop|status" >&2
    exit 1
    ;;
esac

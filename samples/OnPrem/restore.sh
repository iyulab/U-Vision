#!/bin/sh
# Restore a backup made by backup.sh into the engine's data volume — REPLACES what is there now.
# Run it from this folder (where compose.yaml is).   sh restore.sh backup/u-vision-data-<time>.tgz
set -eu
export MSYS_NO_PATHCONV=1
[ "$#" -eq 1 ] && [ -f "$1" ] || { echo "usage: sh restore.sh backup/u-vision-data-<time>.tgz" >&2; exit 64; }
FILE=$(basename "$1")
DIR=$(cd "$(dirname "$1")" && { pwd -W 2>/dev/null || pwd; })   # Git Bash for Windows: C:/... ; elsewhere plain pwd
ENGINE=$(docker compose ps -aq engine)
[ -n "$ENGINE" ] || { echo "no engine container here — run 'docker compose up -d' once first" >&2; exit 1; }
docker compose stop engine
trap 'docker compose start engine' EXIT
docker run --rm --volumes-from "$ENGINE" -v "$DIR:/backup:ro" alpine \
  sh -c "find /data -mindepth 1 -delete && tar xzf /backup/$FILE -C /data"
echo "restored $FILE"

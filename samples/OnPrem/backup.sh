#!/bin/sh
# Back up the engine's data volume to ./backup/u-vision-data-<UTC time>.tgz.
# The engine keeps one writer on the data folder, so it is stopped for the copy and started again after.
# Run it from this folder (where compose.yaml is).   sh backup.sh
set -eu
export MSYS_NO_PATHCONV=1
mkdir -p backup
HERE=$(pwd -W 2>/dev/null || pwd)   # Git Bash for Windows: C:/... ; elsewhere plain pwd
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
ENGINE=$(docker compose ps -aq engine)
[ -n "$ENGINE" ] || { echo "no engine container here — run this where compose.yaml is" >&2; exit 1; }
docker compose stop engine
trap 'docker compose start engine' EXIT
trap 'exit 130' INT TERM   # dash skips the EXIT trap on Ctrl+C unless the shell exits by itself
docker run --rm --volumes-from "$ENGINE" -v "$HERE/backup:/backup" alpine sh -c '
  tar czf "/backup/$1" -C /data . && cd /data &&
  echo "holds $(ls -d */scenario.json 2>/dev/null | wc -l) scenarios, $(find . -type f | wc -l) files"' sh "u-vision-data-$STAMP.tgz"
echo "backup/u-vision-data-$STAMP.tgz"

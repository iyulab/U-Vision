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
trap 'exit 130' INT TERM   # dash skips the EXIT trap on Ctrl+C unless the shell exits by itself
# Unpack next to the data first and swap only when the whole archive came out: a damaged or cut-off backup, or a disk
# without room for both, leaves the current data as it was.
docker run --rm --volumes-from "$ENGINE" -v "$DIR:/backup:ro" alpine sh -c '
  rm -rf /data/.restoring && mkdir /data/.restoring || exit 1
  if ! tar xzf "/backup/$1" -C /data/.restoring || [ -z "$(ls -A /data/.restoring)" ]; then
    rm -rf /data/.restoring
    echo "NOT restored: $1 could not be unpacked. The data is what it was before." >&2
    exit 1
  fi
  find /data -mindepth 1 -maxdepth 1 ! -name .restoring -exec rm -rf {} + &&
  find /data/.restoring -mindepth 1 -maxdepth 1 -exec mv {} /data/ \; &&
  rmdir /data/.restoring ||
  { echo "Stopped while replacing the data. Run the same restore again." >&2; exit 1; }
  cd /data && echo "holds $(ls -d */scenario.json 2>/dev/null | wc -l) scenarios, $(find . -type f | wc -l) files — compare with what backup.sh said"' sh "$FILE"
echo "restored $FILE"

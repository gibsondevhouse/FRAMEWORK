#!/usr/bin/env bash
# Non-destructive restore drill (see docs/operations.md, "Restore drill").
#
# Downloads the newest encrypted critical archive, decrypts it, and restores it into a
# THROWAWAY container + volume - the live deployment is never touched. Prints the restored
# subscriber list so the operator can eyeball the account count against expectations.
#
# Requirements on the HOST: docker, rclone (with the same remote configured), age, and
# AGE_KEYFILE pointing at the age private key file (the operator keeps it off the server).
set -euo pipefail

: "${BACKUP_RCLONE_REMOTE:?set BACKUP_RCLONE_REMOTE (the rclone remote)}"
: "${AGE_KEYFILE:?set AGE_KEYFILE (path to the age private key)}"
IMAGE="${FRAMEWORK_IMAGE:-framework-app:local}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== drill: newest remote archive =="
ARCHIVE="$(rclone lsf "$BACKUP_RCLONE_REMOTE" --include 'critical-*.zip.age' | sort | tail -1)"
[ -n "$ARCHIVE" ] || { echo "no critical archive on the remote" >&2; exit 1; }
echo "    $ARCHIVE"
rclone copyto "$BACKUP_RCLONE_REMOTE/$ARCHIVE" "$WORK/$ARCHIVE"

echo "== drill: decrypt with the operator's age key =="
age -d -i "$AGE_KEYFILE" -o "$WORK/critical.zip" "$WORK/$ARCHIVE"

echo "== drill: throwaway container + volume =="
docker volume rm -f fw-drill-data >/dev/null 2>&1 || true
docker rm -f fw-restore-drill >/dev/null 2>&1 || true
docker run -d --name fw-restore-drill -v fw-drill-data:/data \
  -e FRAMEWORK_DATA_DIR=/data "$IMAGE" sleep infinity >/dev/null
docker cp "$WORK/critical.zip" fw-restore-drill:/tmp/critical.zip

echo "== drill: verify + restore into the throwaway volume =="
docker exec fw-restore-drill python -m app.backup verify /tmp/critical.zip
docker exec fw-restore-drill python -m app.backup restore /tmp/critical.zip --yes

echo "== drill: boot the restored app and check it =="
docker exec -d fw-restore-drill python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
ok=""
for _ in $(seq 1 30); do
  if docker exec fw-restore-drill python -c \
      "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=2)"; then
    ok=1
    break
  fi
  sleep 1
done
[ -n "$ok" ] || { echo "/healthz never came up" >&2; docker logs fw-restore-drill; exit 1; }
echo "    /healthz ok; restored accounts:"
docker exec fw-restore-drill python -m app.accounts list

echo "== drill: cleanup =="
docker rm -f fw-restore-drill >/dev/null
docker volume rm fw-drill-data >/dev/null
echo "restore drill passed"

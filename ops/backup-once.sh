#!/usr/bin/env bash
# One backup pass for a hosted FRAMEWORK deployment.
#
# Runs inside the backup sidecar (docker compose --profile backup up -d) or on any host that
# has the app's Python environment, `age` and `rclone` (see docs/operations.md, "Off-site
# encrypted backups"). Each pass:
#   1. writes a full on-box backup (every store and tree JSON; never .env or the access token),
#   2. writes the small critical archive (accounts + workspaces + sources),
#   3. encrypts the critical archive to BACKUP_AGE_RECIPIENT and copies it to
#      BACKUP_RCLONE_REMOTE (both from hosted.env), and prunes by BACKUP_RETENTION_DAYS,
#   4. pings ALERT_WEBHOOK_URL with backup_ok / backup_failed (never with secrets).
set -euo pipefail

STAMP="$(date -u +%Y%m%d-%H%M%S)"
BACKUP_DIR="${BACKUP_DIR:-/data/backups}"
RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"
AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
WEBHOOK="${ALERT_WEBHOOK_URL:-}"
PYTHON="${PYTHON:-python}"

alert() { # event detail
  [ -z "$WEBHOOK" ] && return 0
  "$PYTHON" - "$1" "$2" <<'EOF' | curl -fsS -m 10 -X POST "$WEBHOOK" -H 'Content-Type: application/json' -d @- || true
import datetime, json, sys
print(json.dumps({"event": sys.argv[1], "detail": sys.argv[2],
                  "at": datetime.datetime.now(datetime.timezone.utc).isoformat()}))
EOF
}

fail() {
  alert backup_failed "$1"
  echo "backup failed: $1" >&2
  exit 1
}

mkdir -p "$BACKUP_DIR"

# 1. Full on-box backup (all stores and tree JSONs; credentials are never archived).
"$PYTHON" -m app.backup create --out "$BACKUP_DIR/framework-backup-$STAMP.zip" \
  || fail "full backup did not complete"

# 2. The small archive that leaves the box: accounts (subscribers cannot be rebuilt from
#    anywhere else), workspaces, and the source selection.
CRIT="$BACKUP_DIR/critical-$STAMP.zip"
"$PYTHON" -m app.backup create --only critical --out "$CRIT" \
  || fail "critical backup did not complete"

# 3. Encrypt to the age recipient and upload; keep the local copies pruned by retention.
if [ -n "$RCLONE_REMOTE" ] && [ -n "$AGE_RECIPIENT" ]; then
  age -r "$AGE_RECIPIENT" -o "$CRIT.age" "$CRIT" || fail "age encryption failed"
  rclone copyto "$CRIT.age" "$RCLONE_REMOTE/critical-$STAMP.zip.age" || fail "rclone upload failed"
  find "$BACKUP_DIR" -name 'critical-*.zip.age' -mtime "+$RETENTION_DAYS" -delete
  rclone delete --min-age "${RETENTION_DAYS}d" "$RCLONE_REMOTE" --include 'critical-*.zip.age' \
    || fail "remote prune failed"
  rm -f "$CRIT.age"
else
  echo "BACKUP_AGE_RECIPIENT or BACKUP_RCLONE_REMOTE is unset; the critical archive stays on-box" >&2
fi

# 4. Prune full backups by the same window.
find "$BACKUP_DIR" -name 'framework-backup-*.zip' -mtime "+$RETENTION_DAYS" -delete

alert backup_ok "full + critical backup $STAMP"
echo "backup ok: $STAMP"

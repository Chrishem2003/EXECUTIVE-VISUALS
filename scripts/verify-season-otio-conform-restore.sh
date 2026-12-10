#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
restore_db="${OTIO_RESTORE_DATABASE_NAME:-ev_otio_restore_${GITHUB_RUN_ID:-local}_${GITHUB_RUN_ATTEMPT:-1}}"
if [[ ! "$restore_db" =~ ^[a-zA-Z][a-zA-Z0-9_]{0,62}$ ]]; then
  echo "OTIO restore database name is invalid." >&2
  exit 1
fi

dump_file="${RUNNER_TEMP:-/tmp}/season-otio-conform-${GITHUB_RUN_ID:-local}.dump"
restore_url="${DATABASE_URL%/*}/$restore_db"
cleanup() {
  if [[ -n "${restore_db:-}" ]]; then
    dropdb --if-exists --maintenance-db="$DATABASE_URL" "$restore_db" >/dev/null 2>&1 || true
  fi
  rm -f "$dump_file"
}
trap cleanup EXIT

before="$(psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -Atc "
  SELECT COALESCE(string_agg(
    r.project_id || ':' || r.series_id || ':' || r.season_id || ':' ||
    r.revision::text || ':' || r.id || ':' || COALESCE(r.parent_revision_id,'<root>') || ':' ||
    r.checksum || ':' || a.status,
    E'\\n' ORDER BY r.project_id,r.series_id,r.season_id,r.revision
  ), '')
  FROM executive_visuals_core.season_otio_conform_revisions r
  JOIN executive_visuals_core.season_otio_conform_approvals a
    ON a.project_id=r.project_id AND a.id=r.approval_id
  WHERE r.project_id LIKE 'batch381-project-%'
")"
if [[ -z "$before" ]]; then
  echo "No persisted OTIO conform revisions exist to exercise backup and restore." >&2
  exit 1
fi

pg_dump --format=custom --no-owner --no-acl --dbname="$DATABASE_URL" --file="$dump_file"
createdb --maintenance-db="$DATABASE_URL" "$restore_db"
pg_restore --exit-on-error --no-owner --no-acl --dbname="$restore_url" "$dump_file"

after="$(psql "$restore_url" -X -v ON_ERROR_STOP=1 -Atc "
  SELECT COALESCE(string_agg(
    r.project_id || ':' || r.series_id || ':' || r.season_id || ':' ||
    r.revision::text || ':' || r.id || ':' || COALESCE(r.parent_revision_id,'<root>') || ':' ||
    r.checksum || ':' || a.status,
    E'\\n' ORDER BY r.project_id,r.series_id,r.season_id,r.revision
  ), '')
  FROM executive_visuals_core.season_otio_conform_revisions r
  JOIN executive_visuals_core.season_otio_conform_approvals a
    ON a.project_id=r.project_id AND a.id=r.approval_id
  WHERE r.project_id LIKE 'batch381-project-%'
")"
if [[ "$before" != "$after" ]]; then
  echo "Restored OTIO conform revision history or approval states differ from the source database." >&2
  diff -u <(printf '%s\\n' "$before") <(printf '%s\\n' "$after") || true
  exit 1
fi

restored_count="$(psql "$restore_url" -X -v ON_ERROR_STOP=1 -Atc \
  "SELECT count(*) FROM executive_visuals_core.season_otio_conform_revisions")"
echo "Restored $restored_count immutable OTIO conform revision(s); parent lineage, checksums and approval states match."

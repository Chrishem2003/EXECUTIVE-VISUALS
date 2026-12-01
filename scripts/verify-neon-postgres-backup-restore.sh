#!/usr/bin/env bash
set -euo pipefail

: "${POSTGRES_SERVICE_CONTAINER_ID:?PostgreSQL service container ID is required}"
: "${SOURCE_DATABASE:?Source database name is required}"
POSTGRES_USER="${POSTGRES_USER:-postgres}"

# Never reuse or drop a fixed database name. The restore target is unique to this
# process and is the only database this script may remove.
restore_db="ev_restore_${$}_${RANDOM}_${RANDOM}"
tmp="$(mktemp -d)"
cleanup() {
  docker exec "$POSTGRES_SERVICE_CONTAINER_ID" dropdb --if-exists -U "$POSTGRES_USER" "$restore_db" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

docker exec "$POSTGRES_SERVICE_CONTAINER_ID" pg_dump -U "$POSTGRES_USER" -d "$SOURCE_DATABASE" -Fc >"$tmp/source.dump"
test -s "$tmp/source.dump"

docker exec "$POSTGRES_SERVICE_CONTAINER_ID" createdb -U "$POSTGRES_USER" "$restore_db"
docker exec -i "$POSTGRES_SERVICE_CONTAINER_ID" pg_restore -U "$POSTGRES_USER" -d "$restore_db" --exit-on-error <"$tmp/source.dump"

schema_signature() {
  local database="$1"
  docker exec "$POSTGRES_SERVICE_CONTAINER_ID" psql -U "$POSTGRES_USER" -d "$database" -X -At -v ON_ERROR_STOP=1 -c "
    SELECT
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='executive_visuals' AND c.relkind IN ('r','p','v','m','S')) || ':' ||
      (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='executive_visuals') || ':' ||
      (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='executive_visuals' AND NOT t.tgisinternal) || ':' ||
      (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='executive_visuals') || ':' ||
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='executive_visuals' AND c.relrowsecurity) || ':' ||
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='executive_visuals' AND c.relforcerowsecurity)
  "
}

source_schema="$(schema_signature "$SOURCE_DATABASE")"
restored_schema="$(schema_signature "$restore_db")"
if [[ "$source_schema" != "$restored_schema" ]]; then
  echo "PostgreSQL schema/security-object restore mismatch." >&2
  echo "Source:   $source_schema" >&2
  echo "Restored: $restored_schema" >&2
  exit 1
fi

mapfile -t tables < <(docker exec "$POSTGRES_SERVICE_CONTAINER_ID" psql -U "$POSTGRES_USER" -d "$SOURCE_DATABASE" -X -At -v ON_ERROR_STOP=1 -c "SELECT format('%I.%I',schemaname,tablename) FROM pg_tables WHERE schemaname='executive_visuals' ORDER BY 1")
for table in "${tables[@]}"; do
  source_count="$(docker exec "$POSTGRES_SERVICE_CONTAINER_ID" psql -U "$POSTGRES_USER" -d "$SOURCE_DATABASE" -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM $table")"
  restored_count="$(docker exec "$POSTGRES_SERVICE_CONTAINER_ID" psql -U "$POSTGRES_USER" -d "$restore_db" -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM $table")"
  if [[ "$source_count" != "$restored_count" ]]; then
    echo "PostgreSQL row-count mismatch for $table (source=$source_count restored=$restored_count)." >&2
    exit 1
  fi
done

echo "PostgreSQL backup/restore passed: schema/security signature $source_schema; ${#tables[@]} tables row-count verified."

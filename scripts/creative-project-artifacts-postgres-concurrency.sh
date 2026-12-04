#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pids=()
for i in $(seq 1 10); do
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -t -A \
    -c "SET ROLE service_role" \
    -c "SELECT revision FROM executive_visuals.append_creative_project_artifact(gen_random_uuid(),'423e4567-e89b-42d3-a456-426614174001','123e4567-e89b-42d3-a456-426614174000','creative_direction',repeat('c',64),repeat('d',64),'{\"brief\":\"concurrent\"}'::jsonb,'{\"plan\":\"ci\"}'::jsonb,'ci-concurrency','{}'::jsonb)" \
    >"$tmp/$i" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
actual="$(cat "$tmp"/* | awk '/^[0-9]+$/ { print }' | sort -n | paste -sd, -)"
expected="$(seq 1 10 | paste -sd, -)"
if [[ "$actual" != "$expected" ]]; then
  echo "Concurrent append revisions were not unique and contiguous: expected $expected, received $actual" >&2
  exit 1
fi
echo "Concurrent append allocation passed: $actual"

campaign_pids=()
for i in $(seq 1 10); do
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -q -t -A \
    -c "SET ROLE service_role" \
    -c "SELECT revision FROM executive_visuals.append_campaign_delivery_pack(gen_random_uuid(),'423e4567-e89b-42d3-a456-426614174001','123e4567-e89b-42d3-a456-426614174000',repeat('e',64),repeat('f',64),'{\"campaign\":{\"product\":\"Concurrent campaign\",\"promise\":\"Verified promise\"},\"brand\":{}}'::jsonb,'{\"schemaVersion\":1,\"packType\":\"executive_visuals_campaign_delivery\",\"status\":\"planning_only_requires_human_review\",\"createdAt\":\"2026-12-04T10:00:00.000Z\",\"campaign\":{\"product\":\"Concurrent campaign\",\"promise\":\"Verified promise\"},\"brand\":{},\"claimReview\":[],\"complianceChecks\":[],\"outputs\":[{\"template\":{},\"targetDurationSeconds\":30,\"hooks\":[{},{},{}],\"scriptBeats\":[],\"productionNotes\":[]}]}'::jsonb)" \
    >"$tmp/campaign-$i" &
  campaign_pids+=("$!")
done
for pid in "${campaign_pids[@]}"; do wait "$pid"; done
campaign_actual="$(cat "$tmp"/campaign-* | awk '/^[0-9]+$/ { print }' | sort -n | paste -sd, -)"
campaign_expected="$(seq 1 10 | paste -sd, -)"
if [[ "$campaign_actual" != "$campaign_expected" ]]; then
  echo "Concurrent campaign revision allocation was not unique and contiguous: expected $campaign_expected, received $campaign_actual" >&2
  exit 1
fi
echo "Concurrent campaign revision allocation passed: $campaign_actual"

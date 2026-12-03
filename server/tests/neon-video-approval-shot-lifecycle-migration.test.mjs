import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../../database/neon/migrations/0028_video_approval_shot_lifecycle.sql", import.meta.url);

test("Neon approval shots persist terminal state, provider receipts and private output asset IDs", async () => {
  const sql = await readFile(migrationPath, "utf8");
  for (const column of ["status", "storyboard_shot_id", "provider_task_id", "output_asset_ids",
    "actual_amount_micros", "actual_credits", "currency", "cost_evidence_reference", "error_json",
    "started_at", "completed_at"]) {
    assert.match(sql, new RegExp("add column if not exists " + column, "i"), column);
  }
  assert.match(sql, /output_asset_ids jsonb not null default '\[\]'::jsonb/i);
});

test("job state trigger verifies immutable approval and shot identity before recording receipts", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /new\.input->>'approvalRequestHash'/);
  assert.match(sql, /new\.input->>'requestHash'/);
  assert.match(sql, /s\.job_id=new\.id/);
  assert.match(sql, /s\.provider=new\.input->>'provider'/);
  assert.match(sql, /s\.model=new\.input->>'model'/);
  assert.match(sql, /after update of status on executive_visuals\.jobs/i);
  assert.match(sql, /Backfill already-finished approved shots/);
  assert.match(sql, /j\.input->>'approvalRequestHash'=a\.request_hash/);
  assert.match(sql, /security definer[\s\S]*?set search_path=''/i);
});

test("approval parent state aggregates shot outcomes and read RPC exposes output lineage", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /when v_succeeded=v_total then 'completed'/);
  assert.match(sql, /when v_succeeded\+v_partial>0 then 'partial'/);
  assert.match(sql, /prevent_video_approval_status_regression_v1/);
  assert.match(sql, /old\.status in \('completed','partial','failed','cancelled'\)/);
  assert.match(sql, /'output_asset_ids',s\.output_asset_ids/);
  assert.match(sql, /'storyboard_shot_id',s\.storyboard_shot_id/);
  assert.match(sql, /'provider_task_id',s\.provider_task_id/);
});

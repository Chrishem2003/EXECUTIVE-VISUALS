import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const sql=await readFile(new URL("../../database/neon/migrations/0023_workflow_asset_library_list.sql",import.meta.url),"utf8");

test("asset library list RPC is project-scoped, ready-only, bounded and metadata-only",()=>{
 for(const fragment of [
  "list_workflow_assets_v1",
  "p_limit NOT BETWEEN 1 AND 100",
  "a.owner_id=p_owner_id AND a.project_id=p_project_id",
  "a.state='ready' AND a.deleted_at IS NULL",
  "ORDER BY a.created_at DESC,a.id DESC",
  "LIMIT p_limit",
  "RETURNS TABLE(",
  "metadata jsonb"
 ])assert.ok(sql.includes(fragment),"asset library migration is missing "+fragment);
 assert.doesNotMatch(sql,/object_path text/);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM/i);
});

test("only the API login receives asset list RPC execution, never direct table access",()=>{
 assert.ok(sql.includes("FROM PUBLIC,executive_visuals_worker_login"));
 assert.ok(sql.includes("TO executive_visuals_api_login"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.list_workflow_assets_v1"));
});

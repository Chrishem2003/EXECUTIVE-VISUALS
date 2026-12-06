import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("core PostgreSQL worker migration adds fenced leases and bounded recovery",async()=>{
 const sql=await readFile(new URL("../migrations/postgres/0004-core-worker-leases.sql",import.meta.url),"utf8");
 for(const column of ["lease_token","cancel_requested_at"])assert.match(sql,new RegExp("ADD COLUMN IF NOT EXISTS "+column));
 for(const fn of ["claim_next_job_v1","renew_job_lease_v1","assert_job_lease_v1","job_cancellation_requested_v1","pause_job_for_approval_v1","settle_job_v1","recover_expired_jobs_v1","request_job_cancellation_v1"])assert.match(sql,new RegExp("FUNCTION executive_visuals_core\."+fn));
 assert.match(sql,/FOR UPDATE SKIP LOCKED/);
 assert.match(sql,/SECURITY DEFINER[\s\S]*SET search_path = pg_catalog, executive_visuals_core/);
 assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals_core\.claim_next_job_v1[\s\S]*FROM PUBLIC/);
 assert.match(sql,/attempt_count<j\.max_attempts/);
 assert.match(sql,/lease_token=p_lease_token/);
 assert.match(sql,/cancel_requested_at/);
 assert.match(sql,/INSERT INTO executive_visuals_core\.job_events/);
});

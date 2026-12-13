import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const sql=await readFile(new URL("../../scripts/verify-neon-batch178-tenant-rls-postgres.sql",import.meta.url),"utf8");

test("real PostgreSQL RLS acceptance switches tenant context on one reused API connection",()=>{
 assert.match(sql,/set local role executive_visuals_api_login/i);
 assert.match(sql,/set_config\('app\.owner_id',[\s\S]*?true\)/i);
 assert.match(sql,/Simulate reuse of the same pooled connection for a different tenant/);
 assert.match(sql,/Cross-tenant audio submission read was not denied/);
 assert.match(sql,/Cross-tenant localization update was not denied/);
 assert.match(sql,/Cross-tenant vector update was not denied/);
 assert.match(sql,/Cross-tenant insert passed the RLS WITH CHECK policy/);
 assert.match(sql,/reset app\.owner_id/i);
 assert.match(sql,/Unset tenant context exposed audio rows/);
 assert.match(sql,/rollback;/i);
});

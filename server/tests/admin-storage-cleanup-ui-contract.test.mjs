import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/admin-operations-workspace.ts",import.meta.url),"utf8");

test("administrator workspace exposes quarantine records with read-only operator messaging",()=>{
 assert.match(source,/Quarantined storage cleanup/);
 assert.match(source,/\/api\/admin\/storage-cleanup\/quarantine\?/);
 assert.match(source,/No retry, delete, completion or object-storage action is available here/);
 assert.match(source,/data-admin-cleanup-refresh/);
 assert.match(source,/data-admin-cleanup-more/);
 assert.match(source,/data-admin-cleanup-apply/);
 assert.match(source,/data-admin-cleanup-clear/);
 assert.match(source,/Choose a valid date range with From no later than To/);
 assert.match(source,/state\.quarantineFrom="";state\.quarantineTo=""/);
 assert.match(source,/new Date\(state\.quarantineFrom\)\.toISOString\(\)/);
 assert.match(source,/new Date\(state\.quarantineTo\)\.toISOString\(\)/);
});

test("quarantine UI escapes operator-controlled storage metadata before rendering",()=>{
 assert.match(source,/esc\(item\.objectPath\)/);
 assert.match(source,/esc\(item\.lastError\|\|/);
 assert.match(source,/esc\(item\.id\)/);
});

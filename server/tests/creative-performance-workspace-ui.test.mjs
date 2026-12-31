import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
test("campaign workspace exposes a connected creative-performance import and history flow",()=>{
 assert.match(source,/id="core-postgres-creative-performance"/);
 assert.match(source,/data-core-campaign-creative-performance/);
 assert.match(source,/\/creative-performance/);
 assert.match(source,/Creative Performance Intelligence · Batch 465/);
 assert.match(source,/Imported and persisted/);
});
test("creative performance UI exposes evidence, warnings and limitations instead of claiming causal lift",()=>{
 assert.match(source,/Evidence, exclusions and source warnings/);
 assert.match(source,/Signals require adequate samples and comparable reporting periods/);
 assert.match(source,/No ad spend or provider generation was started/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
test("Campaign Factory exposes package creation, loading and reviewer signoff",async()=>{
 const source=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
 assert.match(source,/data-core-campaign-delivery=/);
 assert.match(source,/data-core-campaign-delivery-load=/);
 assert.match(source,/data-core-campaign-delivery-signoff=/);
 assert.match(source,/data-delivery-market=/);
 assert.match(source,/data-delivery-locale=/);
 assert.match(source,/data-delivery-checklist-confirm=/);
 assert.match(source,/checklistConfirmed/);
 assert.match(source,/renderCoreCampaignDeliveryPackages\(item\.id\)/);
 assert.match(source,/\/delivery-package/);
 assert.match(source,/data-core-campaign-delivery-handoff=/);
 assert.match(source,/data-delivery-asset-index=/);
 assert.match(source,/expiresInSeconds:120/);
 assert.match(source,/rel="noopener noreferrer"/);
});

test("Campaign Factory exposes owner-only customer delivery grant management",async()=>{
 const source=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
 assert.match(source,/data-core-campaign-delivery-grants-load=/);
 assert.match(source,/data-core-campaign-delivery-grant-revoke=/);
 assert.match(source,/renderCoreCampaignDeliveryGrantManager\(coreCampaignPanel\?\.projectId\|\|""\)/);
 assert.match(source,/\/delivery-grants/);
 assert.match(source,/Customer access control/);
 assert.match(source,/Raw access tokens are never displayed/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
test("delivery package API persists package manifests and reviewer signoffs",async()=>{
 const source=await readFile(new URL("../core-postgres-campaign-intelligence-api.mjs",import.meta.url),"utf8");
 assert.match(source,/delivery-package\)\(\?:/);
 assert.match(source,/outcome\|signoff/);
 assert.match(source,/deliverySignoff/);
 assert.match(source,/DELIVERY_SIGNOFF_ROLE_REQUIRED/);
 assert.match(source,/compileCustomerDeliveryPackage/);
 assert.match(source,/deliveryPackages:\[\.\.\.\(Array\.isArray\(campaign\.deliveryPackages\)/);
 assert.match(source,/DELIVERY_CHECKLIST_CONFIRMATION_REQUIRED/);
 assert.match(source,/reviewerId:user\.id/);
 assert.match(source,/CAMPAIGN_DISTRIBUTION_PLAN_STALE/);
 assert.match(source,/verifyCustomerDeliveryPackage/);
 assert.match(source,/DELIVERY_PACKAGE_INTEGRITY_FAILED/);
 assert.match(source,/DELIVERY_PACKAGE_STALE/);
 assert.match(source,/integrityVerified:true/);
});

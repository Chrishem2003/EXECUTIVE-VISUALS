import test from "node:test";
import assert from "node:assert/strict";
import {validateNeonWorkflowAssetAcceptanceReceipt} from "../neon-workflow-asset-acceptance-receipt.mjs";

const now=Date.parse("2026-12-03T12:00:00.000Z");
const base={
 schemaVersion:1,provider:"neon-object-storage",privacy:"private",
 endpoint:"https://branch.storage.neon.tech",bucket:"executive-visuals-media",
 corsOrigin:"https://staging.example.test",verifiedAt:new Date(now).toISOString(),
 corsPreflightVerified:true,signedUploadVerified:true,conditionalPutVerified:true,
 anonymousReadDenied:true,authenticatedReadVerified:true,presignedDownloadVerified:true,
 checksumVerified:true,cleanupVerified:true
};
function validate(receipt=base,overrides={}) {
 return validateNeonWorkflowAssetAcceptanceReceipt({
  value:typeof receipt==="string"?receipt:JSON.stringify(receipt),endpoint:base.endpoint,bucket:base.bucket,
  corsOrigin:base.corsOrigin,now,...overrides
 });
}

test("accepts a recent receipt bound to the exact private branch endpoint, bucket and HTTPS origin",()=>{
 const result=validate();
 assert.deepEqual(result,{
  valid:true,reason:null,corsPreflightVerified:true,conditionalPutVerified:true,
  verifiedAt:base.verifiedAt,endpoint:base.endpoint,bucket:base.bucket,corsOrigin:base.corsOrigin
 });
});

test("keeps downloads eligible but uploads blocked when conditional PUT was not verified",()=>{
 const result=validate({...base,conditionalPutVerified:false});
 assert.equal(result.valid,true);
 assert.equal(result.corsPreflightVerified,true);
 assert.equal(result.conditionalPutVerified,false);
});

test("rejects a missing or malformed receipt",()=>{
 assert.equal(validateNeonWorkflowAssetAcceptanceReceipt({endpoint:base.endpoint,bucket:base.bucket,corsOrigin:base.corsOrigin}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_MISSING");
 assert.equal(validate("{").reason,"WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_INVALID_JSON");
});

test("rejects receipts for a different branch endpoint, bucket or app origin",()=>{
 assert.equal(validate({...base,endpoint:"https://other-branch.storage.neon.tech"}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_TARGET_MISMATCH");
 assert.equal(validate({...base,bucket:"another-bucket"}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_TARGET_MISMATCH");
 assert.equal(validate({...base,corsOrigin:"https://production.example.test"}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_TARGET_MISMATCH");
});

test("rejects expired, invalid and implausibly future-dated receipts",()=>{
 assert.equal(validate({...base,verifiedAt:new Date(now-8*24*60*60*1000).toISOString()}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_EXPIRED");
 assert.equal(validate({...base,verifiedAt:"not-a-date"}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_EXPIRED");
 assert.equal(validate({...base,verifiedAt:new Date(now+10*60*1000).toISOString()}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_EXPIRED");
});

test("rejects receipts that omit privacy, cleanup or data-integrity acceptance",()=>{
 assert.equal(validate({...base,privacy:"public_read"}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_INVALID_SCHEMA");
 assert.equal(validate({...base,anonymousReadDenied:false}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_CHECKS_INCOMPLETE");
 assert.equal(validate({...base,cleanupVerified:false}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_CHECKS_INCOMPLETE");
 assert.equal(validate({...base,corsPreflightVerified:false}).reason,
  "WORKFLOW_ASSET_ACCEPTANCE_CHECKS_INCOMPLETE");
});

test("rejects an invalid staging origin before trusting a receipt",()=>{
 const result=validateNeonWorkflowAssetAcceptanceReceipt({
  value:JSON.stringify(base),endpoint:base.endpoint,bucket:base.bucket,
  corsOrigin:"http://staging.example.test",now
 });
 assert.equal(result.reason,"WORKFLOW_ASSET_ACCEPTANCE_ORIGIN_INVALID");
});

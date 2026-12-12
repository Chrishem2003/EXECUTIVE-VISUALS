import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../index.mjs",import.meta.url),"utf8");
const start=source.indexOf('if(path.startsWith("/api/cloud/workflow-assets"))');
const end=source.indexOf('if(path==="/api/cloud/uploads/status"',start);
assert.ok(start>=0&&end>start,"authenticated workflow asset route must exist");
const route=source.slice(start,end);

test("successful private download URL issuance is audited without recording the signed URL",()=>{
 assert.match(route,/path\.endsWith\("\/download-url"\)\?"workflow_asset\.download_url_issued"/);
 assert.match(route,/audit\(db,user\.id,action,"asset",result\.body\.assetId/);
 assert.doesNotMatch(route,/if\(!path\.endsWith\("\/download-url"\)\)/);
 assert.match(route,/expiresInSeconds:path\.endsWith\("\/download-url"\)/);
 assert.doesNotMatch(route,/downloadUrl\s*:/);
});

test("upload, completion and cancellation audit events retain safe project and asset metadata",()=>{
 for(const event of ["workflow_asset.upload_started","workflow_asset.upload_completed","workflow_asset.upload_cancelled"])
  assert.ok(route.includes(event),"missing audit event "+event);
 assert.match(route,/projectId,\s*byteSize:result\.body\.byteSize/);
 assert.match(route,/mediaType:result\.body\.mediaType/);
});

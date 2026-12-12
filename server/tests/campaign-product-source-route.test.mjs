import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source=await readFile(new URL("../index.mjs",import.meta.url),"utf8");

test("campaign product preview route is project-scoped and requires editor authorization",()=>{
 const start=source.indexOf('const campaignProductImportMatch=path.match');
 const end=source.indexOf('const researchImportMatch=path.match',start);
 const route=source.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.ok(route.includes('new RegExp("^/api/projects/([0-9a-f-]+)/campaign-product/preview$","i")'));
 assert.ok(route.includes('cloudProjectRepository.getAccess'));
 assert.ok(route.includes('["owner","editor"].includes(access.accessRole)'));
 assert.ok(route.includes('getProjectAccess(db,user.id,projectId)'));
 assert.ok(route.includes('canWriteProject(db,user.id,projectId)'));
 assert.ok(route.includes("importProductPage(sourceUrl)"));
 assert.ok(route.includes("sourceUrl.length>2048"));
 assert.ok(route.includes("campaign.product_source_previewed"));
});
test("campaign product preview returns extracted facts and never silently approves claims or downloads source images",async()=>{
 const start=source.indexOf('const campaignProductImportMatch=path.match');
 const end=source.indexOf('const researchImportMatch=path.match',start);
 const route=source.slice(start,end);
 assert.ok(route.includes('send(res,200,{ok:true,profile},cors)'));
 const importer=await readFile(new URL("../research-import.mjs",import.meta.url),"utf8");
 assert.ok(importer.includes("approvedClaims:[]"));
 assert.ok(importer.includes("rightsReviewRequired:true"));
 assert.ok(importer.includes('url.protocol!=="https:"'));
});

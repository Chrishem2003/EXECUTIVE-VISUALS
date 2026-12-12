import test from "node:test";
import assert from "node:assert/strict";
import { createCloudTimelineService } from "../cloud-timeline-service.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="423e4567-e89b-42d3-a456-426614174000";

test("cloud timeline service reuses the canonical project repository and authorization boundary",async()=>{
 const authorizationCalls=[];
 const projectRepository={getAccess:async({ownerId:actor,projectId:id})=>actor===ownerId&&id===projectId?{projectId:id,ownerId,accessRole:"owner"}:null};
 const authorize=async input=>{authorizationCalls.push(input);return input.ownerId===ownerId&&input.projectId===projectId&&input.action==="read";};
 const assets={get:async()=>null};
 const service=createCloudTimelineService({
  url:"https://example.supabase.co",serviceRoleKey:"service-secret",
  fetchImpl:async()=>({ok:true,status:200,async text(){return"[]";}}),
  storage:{upload:async()=>({}),remove:async()=>({}),createSignedUrl:async()=>({url:"https://example.supabase.co/private"}),verifyObject:async(path,options={})=>({bucket:"executive-visuals-media",path,size:options.expectedSize,sha256:options.expectedSha256,contentType:options.contentType})},
  projects:projectRepository,authorize
 });
 assert.strictEqual(service.projects,projectRepository);
 const timelines=await service.timelines.list({ownerId,projectId});
 const assetRows=await service.assets.list({ownerId,projectId});
 assert.deepEqual(timelines,[]);
 assert.deepEqual(assetRows,[]);
 assert.deepEqual(authorizationCalls,[
  {ownerId,projectId,action:"read"},
  {ownerId,projectId,action:"read"}
 ]);
});

test("cloud timeline service does not substitute a local project repository when the canonical repository is injected",async()=>{
 const projectRepository={getAccess:async()=>null};
 const service=createCloudTimelineService({
  url:"https://example.supabase.co",serviceRoleKey:"service-secret",
  fetchImpl:async()=>({ok:true,status:200,async text(){return"[]";}}),
  assetService:{assets:{get:async()=>null},storage:null},
  projects:projectRepository,
  authorize:async()=>false
 });
 assert.equal(service.projects,projectRepository);
});

test("shared project authorization denies timeline reads before any Postgres query",async()=>{
 let databaseRequests=0;
 const projectRepository={getAccess:async()=>null};
 const service=createCloudTimelineService({
  url:"https://example.supabase.co",serviceRoleKey:"service-secret",
  fetchImpl:async()=>{databaseRequests++;return{ok:true,status:200,async text(){return"[]";}};},
  assetService:{assets:{get:async()=>null},storage:null},
  projects:projectRepository,
  authorize:async()=>false
 });
 await assert.rejects(()=>service.timelines.list({ownerId,projectId}),error=>error.code==="CLOUD_TIMELINE_ACCESS_DENIED");
 assert.equal(databaseRequests,0);
});

test("shared project authorization denies private asset listing before database access",async()=>{
 let databaseRequests=0;
 const projectRepository={getAccess:async()=>null};
 const service=createCloudTimelineService({
  url:"https://example.supabase.co",serviceRoleKey:"service-secret",
  fetchImpl:async()=>{databaseRequests++;return{ok:true,status:200,async text(){return"[]";}};},
  storage:{upload:async()=>({}),remove:async()=>({}),createSignedUrl:async()=>({url:"https://example.supabase.co/private"}),verifyObject:async(path,options={})=>({bucket:"executive-visuals-media",path,size:options.expectedSize,sha256:options.expectedSha256,contentType:options.contentType})},
  projects:projectRepository,
  authorize:async({action})=>action==="read"&&false
 });
 await assert.rejects(()=>service.assets.list({ownerId,projectId}),error=>error.code==="CLOUD_ASSET_ACCESS_DENIED");
 assert.equal(databaseRequests,0);
});

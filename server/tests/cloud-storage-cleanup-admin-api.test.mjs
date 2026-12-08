import test from "node:test";
import assert from "node:assert/strict";
import {createCloudStorageCleanupAdminApi} from "../cloud-storage-cleanup-admin-api.mjs";

const adminId="11111111-1111-4111-8111-111111111111";
const admin={id:adminId,email:"admin@example.test",emailVerified:true};
const row=(id,at="2026-12-07T12:00:00.000Z")=>({
 id,storage_bucket:"executive-visuals-media",object_path:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/original.mp4",
 reason:"unsafe_cleanup_record",attempts:4,next_attempt_at:"2026-12-07T12:00:00.000Z",
 last_error:"unsafe_cleanup_record",created_at:"2026-12-07T11:00:00.000Z",dead_lettered_at:at
});
function fixture({rows=[],admins="admin@example.test",status=200,serviceRoleKey="private-service-role"}={}){
 const calls=[];
 const api=createCloudStorageCleanupAdminApi({
  url:"https://example.supabase.co",serviceRoleKey,adminEmails:admins,
  fetchImpl:async(url,options)=>{calls.push({url,options});return{ok:status>=200&&status<300,status,async json(){return rows;}};}
 });
 return{api,calls};
}

test("requires an explicit allowlist and verified administrator identity",async()=>{
 const f=fixture();
 assert.equal((await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:null,query:{}})).status,401);
 assert.equal((await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:{...admin,email:"other@example.test"},query:{}})).status,403);
 assert.equal((await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:{...admin,emailVerified:false},query:{}})).status,403);
 assert.equal((await f.api.handle({method:"POST",path:"/api/admin/storage-cleanup/quarantine",user:admin,query:{}})).status,405);
 assert.equal(f.calls.length,0);
});

test("lists only quarantined records with bounded, sanitized operator fields",async()=>{
 const f=fixture({rows:[row("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")]});
 const result=await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:admin,query:{limit:"20"}});
 assert.equal(result.status,200);
 assert.equal(result.body.readOnly,true);
 assert.deepEqual(result.body.actions,[]);
 assert.equal(result.body.records[0].status,"quarantined");
 assert.equal(result.body.records[0].lastError,"unsafe_cleanup_record");
 assert.equal(result.body.records[0].objectPath,row("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb").object_path);
 const url=new URL(f.calls[0].url);
 assert.equal(url.searchParams.get("dead_lettered_at"),"not.is.null");
 assert.equal(url.searchParams.get("limit"),"21");
 assert.equal(url.searchParams.get("order"),"dead_lettered_at.desc,id.desc");
 assert.equal(f.calls[0].options.headers.apikey,"private-service-role");
 assert.equal(f.calls[0].options.headers["accept-profile"],"executive_visuals");
 assert.equal(JSON.stringify(result).includes("private-service-role"),false);
});

test("uses stable keyset pagination over quarantine timestamp and ID",async()=>{
 const f=fixture({rows:[
  row("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
  row("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
  row("dddddddd-dddd-4ddd-8ddd-dddddddddddd")
 ]});
 const first=await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:admin,query:{limit:"2"}});
 assert.equal(first.body.records.length,2);
 assert.equal(first.body.hasMore,true);
 const cursor=JSON.parse(Buffer.from(first.body.nextCursor,"base64url").toString("utf8"));
 assert.equal(cursor.id,"cccccccc-cccc-4ccc-8ccc-cccccccccccc");
 const second=await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:admin,query:{limit:"2",cursor:first.body.nextCursor}});
 assert.equal(second.status,200);
 const url=new URL(f.calls[1].url);
 assert.match(url.searchParams.get("or"),/dead_lettered_at\.lt\./);
 assert.match(url.searchParams.get("or"),/id\.lt\.cccccccc-cccc-4ccc-8ccc-cccccccccccc/);
});

test("applies inclusive quarantine date filters before pagination",async()=>{
 const f=fixture();
 const result=await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:admin,query:{
  from:"2026-12-01T00:00:00.000Z",to:"2026-12-07T23:59:59.999Z"
 }});
 assert.equal(result.status,200);
 const params=new URL(f.calls[0].url).searchParams;
 assert.equal(params.get("and"),"(dead_lettered_at.gte.2026-12-01T00:00:00.000Z,dead_lettered_at.lte.2026-12-07T23:59:59.999Z)");
 assert.equal(params.get("limit"),"51");
});

test("validates date filters and rejects malformed cursors and limits before querying",async()=>{
 const f=fixture();
 for(const query of [
  {limit:"0"},{limit:"101"},{limit:"2.5"},{cursor:"bad"},
  {from:"2026-12-08T00:00:00Z",to:"2026-12-07T00:00:00Z"},
  {from:"yesterday"},{from:"2026-12-07T12:00"},{from:"2026-02-30T00:00:00Z"}
 ]){
  const result=await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:admin,query});
  assert.equal(result.status,400);
 }
 assert.equal(f.calls.length,0);
});

test("uses modern Supabase secret keys as apikey only, never as bearer JWTs",async()=>{
 const f=fixture({serviceRoleKey:"sb_secret_modern_key"});
 assert.equal(await f.api.checkReadiness(),true);
 assert.equal(f.calls[0].options.headers.apikey,"sb_secret_modern_key");
 assert.equal(Object.hasOwn(f.calls[0].options.headers,"authorization"),false);
});

test("readiness verifies the dead-letter migration without reading records",async()=>{
 const f=fixture();
 assert.equal(await f.api.checkReadiness(),true);
 const url=new URL(f.calls[0].url);
 assert.equal(url.searchParams.get("select"),"id,dead_lettered_at");
 assert.equal(url.searchParams.get("dead_lettered_at"),"not.is.null");
 assert.equal(url.searchParams.get("limit"),"0");
});

test("fails closed on storage errors and requires the migration at construction time",async()=>{
 const f=fixture({status:503});
 const result=await f.api.handle({method:"GET",path:"/api/admin/storage-cleanup/quarantine",user:admin,query:{}});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"STORAGE_CLEANUP_QUARANTINE_UNAVAILABLE");
 assert.throws(()=>createCloudStorageCleanupAdminApi({url:"https://example.supabase.co",serviceRoleKey:"x",adminEmails:""}),/allowlist/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createCloudProjectMirror } from "../cloud-project-mirror.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const other="223e4567-e89b-42d3-a456-426614174000";
const stamp="2026-11-29T10:00:00.000Z";
function row(id,{ownerId=owner,name="Campaign",description="Launch assets",settings={aspectRatio:"16:9"},revision=1,archivedAt=null}={}){
 return{id,owner_id:ownerId,name,description,settings_json:JSON.stringify(settings),revision,created_at:stamp,updated_at:stamp,archived_at:archivedAt};
}
function database(seed=[]){
 const rows=new Map(seed.map(x=>[x.id,{...x}])),events=[];
 return{
  rows,events,
  prepare(sql){
   return{
    get(...args){
     if(sql.includes("WHERE id=?"))return rows.get(args[0])||null;
     throw new Error("Unexpected get SQL: "+sql);
    },
    all(...args){
     if(sql.includes("WHERE owner_id=?"))return [...rows.values()].filter(x=>x.owner_id===args[0]).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)));
     throw new Error("Unexpected all SQL: "+sql);
    },
    run(...args){
     if(sql.startsWith("INSERT INTO projects")){
      const [id,owner_id,name,description,settings_json,revision,created_at,updated_at]=args;
      if(rows.has(id))throw new Error("duplicate project");
      rows.set(id,{id,owner_id,name,description,settings_json,revision,created_at,updated_at,archived_at:null});events.push("local:create");return{changes:1};
     }
     if(sql.startsWith("UPDATE projects SET name=")){
      const [name,description,settings_json,revision,updated_at,id,owner_id,expected]=args;
      const current=rows.get(id);if(!current||current.owner_id!==owner_id||current.revision!==expected)return{changes:0};
      Object.assign(current,{name,description,settings_json,revision,updated_at});events.push("local:update");return{changes:1};
     }
     if(sql.startsWith("UPDATE projects SET archived_at=")){
      const [archived_at,updated_at,id,owner_id]=args;const current=rows.get(id);
      if(!current||current.owner_id!==owner_id||current.archived_at)return{changes:0};
      Object.assign(current,{archived_at,updated_at});events.push("local:archive");return{changes:1};
     }
     throw new Error("Unexpected run SQL: "+sql);
    }
   };
  }
 };
}
function cloudRepo(seed=[]){
 const rows=new Map(seed.map(x=>[x.id,{id:x.id,ownerId:x.ownerId??x.owner_id,name:x.name,description:x.description||"",settings:x.settings??JSON.parse(x.settings_json||"{}"),revision:Number(x.revision||1),createdAt:x.createdAt??x.created_at??stamp,updatedAt:x.updatedAt??x.updated_at??stamp,archivedAt:x.archivedAt??x.archived_at??null}])),events=[];
 const repo={
  rows,events,
  async create(input){
   events.push("cloud:create");
   const existing=rows.get(input.projectId);
   if(existing){if(existing.ownerId!==input.ownerId)throw Object.assign(new Error("Denied"),{code:"CLOUD_PROJECT_ACCESS_DENIED"});if(existing.archivedAt)throw Object.assign(new Error("Archived"),{code:"CLOUD_PROJECT_ARCHIVED"});return existing;}
   const value={id:input.projectId,ownerId:input.ownerId,name:input.name,description:input.description,settings:input.settings,revision:input.revision,createdAt:stamp,updatedAt:stamp,archivedAt:null};
   rows.set(value.id,value);return value;
  },
  async list({ownerId}){return [...rows.values()].filter(x=>x.ownerId===ownerId&&!x.archivedAt);},
  async get({ownerId,projectId}){const value=rows.get(projectId);return value&&value.ownerId===ownerId&&!value.archivedAt?value:null;},
  async update({ownerId,projectId,expectedRevision,name,description,settings}){
   events.push("cloud:update");const value=rows.get(projectId);
   if(!value||value.ownerId!==ownerId||value.archivedAt)throw Object.assign(new Error("Missing"),{code:"CLOUD_PROJECT_NOT_FOUND"});
   if(value.revision!==expectedRevision)throw Object.assign(new Error("Conflict"),{code:"CLOUD_PROJECT_REVISION_CONFLICT"});
   if(name!==undefined)value.name=name.trim();if(description!==undefined)value.description=description;if(settings!==undefined)value.settings=settings;
   value.revision++;value.updatedAt="2026-11-29T11:00:00.000Z";return value;
  },
  async archive({ownerId,projectId,expectedRevision}){
   events.push("cloud:archive");const value=rows.get(projectId);
   if(!value)throw Object.assign(new Error("Missing"),{code:"CLOUD_PROJECT_NOT_FOUND"});
   if(value.ownerId!==ownerId)throw Object.assign(new Error("Denied"),{code:"CLOUD_PROJECT_ACCESS_DENIED"});
   if(value.archivedAt)return{id:projectId,archived:true,revision:value.revision,unchanged:true};
   if(value.revision!==expectedRevision)throw Object.assign(new Error("Conflict"),{code:"CLOUD_PROJECT_REVISION_CONFLICT"});
   value.revision++;value.archivedAt="2026-11-29T11:00:00.000Z";return{id:projectId,archived:true,revision:value.revision};
  }
 };
 return repo;
}
const id="423e4567-e89b-42d3-a456-426614174000";


test("gets a durable cloud project and hydrates the local mirror",async()=>{
 const db=database(),cloud=cloudRepo([row(id)]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.get({ownerId:owner,projectId:id});
 assert.equal(result.id,id);assert.equal(db.rows.get(id).owner_id,owner);
});

test("creates the durable cloud record before writing the local operational mirror",async()=>{
 const db=database(),cloud=cloudRepo(),mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.create({ownerId:owner,name:"Campaign",description:"Launch assets",settings:{aspectRatio:"16:9"}});
 assert.equal(result.ownerId,owner);assert.equal(result.revision,1);
 assert.equal(db.rows.get(result.id).owner_id,owner);
 assert.deepEqual(cloud.events,["cloud:create"]);
 assert.deepEqual(db.events,["local:create"]);
});

test("lists cloud projects and restores missing owner project metadata locally",async()=>{
 const db=database(),cloud=cloudRepo([row(id)]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.list({ownerId:owner});
 assert.equal(result.length,1);assert.equal(result[0].id,id);
 assert.equal(db.rows.get(id).name,"Campaign");
 assert.equal(db.rows.get(id).revision,1);
});

test("backfills local-only owner projects to cloud without changing IDs or metadata",async()=>{
 const db=database([row(id,{revision:4})]),cloud=cloudRepo();
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.list({ownerId:owner});
 assert.equal(result.length,1);assert.equal(cloud.rows.get(id).revision,4);
 assert.equal(cloud.rows.get(id).name,"Campaign");
});

test("repairs the one-revision cloud-first update window after a process interruption",async()=>{
 const db=database([row(id,{revision:1,name:"Old local name"})]);
 const cloud=cloudRepo([row(id,{revision:2,name:"New durable name",settings:{aspectRatio:"9:16"}})]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.list({ownerId:owner});
 assert.equal(result.length,1);
 assert.equal(db.rows.get(id).name,"New durable name");
 assert.equal(db.rows.get(id).revision,2);
 assert.deepEqual(JSON.parse(db.rows.get(id).settings_json),{aspectRatio:"9:16"});
});

test("stops rather than overwriting a divergent project revision",async()=>{
 const db=database([row(id,{revision:3,name:"Local edit"})]);
 const cloud=cloudRepo([row(id,{revision:2,name:"Cloud edit"})]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 await assert.rejects(()=>mirror.list({ownerId:owner}),error=>error.code==="CLOUD_PROJECT_MIRROR_CONFLICT");
 assert.equal(db.rows.get(id).name,"Local edit");
 assert.equal(cloud.rows.get(id).name,"Cloud edit");
});

test("updates cloud first and advances the local mirror with optimistic revision checks",async()=>{
 const db=database([row(id)]),cloud=cloudRepo([row(id)]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.update({ownerId:owner,projectId:id,expectedRevision:1,name:"Campaign v2"});
 assert.equal(result.revision,2);assert.equal(db.rows.get(id).name,"Campaign v2");
 assert.equal(db.rows.get(id).revision,2);
 assert.deepEqual(cloud.events,["cloud:create","cloud:update"]);
});

test("rejects stale updates before changing the cloud project",async()=>{
 const db=database([row(id)]),cloud=cloudRepo([row(id)]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 await assert.rejects(()=>mirror.update({ownerId:owner,projectId:id,expectedRevision:0,name:"Wrong"}),error=>error.code==="CLOUD_PROJECT_REVISION_CONFLICT");
 assert.equal(cloud.rows.get(id).revision,1);
 assert.equal(db.rows.get(id).name,"Campaign");
});

test("archives cloud projects without deleting project history and mirrors the archive",async()=>{
 const db=database([row(id)]),cloud=cloudRepo([row(id)]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.archive({ownerId:owner,projectId:id,expectedRevision:1});
 assert.equal(result.archived,true);assert.ok(db.rows.get(id).archived_at);assert.ok(cloud.rows.get(id).archivedAt);
});

test("reconciles a cloud-first archive after the local mirror missed the write",async()=>{
 const db=database([row(id)]);
 const cloud=cloudRepo([{...row(id),archivedAt:"2026-11-29T11:00:00.000Z"}]);
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.list({ownerId:owner});
 assert.deepEqual(result,[]);
 assert.ok(db.rows.get(id).archived_at);
 assert.ok(cloud.rows.get(id).archivedAt);
});

test("refuses cross-tenant local project IDs",async()=>{
 const db=database([row(id,{ownerId:other})]),cloud=cloudRepo();
 const mirror=createCloudProjectMirror({db,repository:cloud});
 await assert.rejects(()=>mirror.update({ownerId:owner,projectId:id,expectedRevision:1,name:"Takeover"}),error=>error.code==="CLOUD_PROJECT_NOT_FOUND");
 assert.equal(cloud.rows.size,0);
});

test("validates project inputs before creating a cloud record",async()=>{
 const db=database(),cloud=cloudRepo(),mirror=createCloudProjectMirror({db,repository:cloud});
 await assert.rejects(()=>mirror.create({ownerId:owner,name:" "}),error=>error.code==="PROJECT_NAME_REQUIRED");
 assert.equal(cloud.rows.size,0);
});

test("includes shared durable projects without hydrating them into the local owner mirror",async()=>{
 const sharedId="523e4567-e89b-42d3-a456-426614174000";
 const db=database(),cloud=cloudRepo([row(id),row(sharedId,{ownerId:other,name:"Shared campaign"})]);
 const originalList=cloud.list.bind(cloud);
 cloud.list=async({ownerId})=>[
  ...(await originalList({ownerId})),
  {...cloud.rows.get(sharedId),accessRole:"editor"}
 ];
 const mirror=createCloudProjectMirror({db,repository:cloud});
 const result=await mirror.list({ownerId:owner});
 assert.deepEqual(result.map(x=>x.id).sort(),[id,sharedId].sort());
 assert.equal(result.find(x=>x.id===sharedId).ownerId,other);
 assert.equal(db.rows.has(sharedId),false);
});

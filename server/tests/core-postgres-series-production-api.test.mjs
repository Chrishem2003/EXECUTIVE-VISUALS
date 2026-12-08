import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresSeriesProductionApi } from "../core-postgres-series-production-api.mjs";
import { WorkspaceRevisionConflictError } from "../core-postgres-project-repository.mjs";

const ACTOR="actor-01",PROJECT="project-01",SERIES="series-01";
function plan(id=SERIES){
 return {id,schemaVersion:1,title:"Northstar Stories",premise:"A documentary series",format:"documentary",genre:"Documentary",
  defaults:{episodeRuntimeSeconds:60},seasons:[{id:"season-01",number:1,title:"Season 1",episodes:[{id:"episode-01",number:1,title:"Episode 1",scenes:[{id:"scene-01",title:"Opening",shots:[{id:"shot-01",durationSeconds:60,prompt:"A maker at work",status:"planned"}]}]}]}],
  createdAt:"2026-12-06T10:00:00.000Z",updatedAt:"2026-12-06T10:00:00.000Z"};
}
function fixture({project=true,saveError=null}={}){
 const state={workspace:null,identityCalls:0,projectCalls:0,readCalls:0,saveCalls:0};
 const repository={
  async ensureActorIdentity(actorId,options){state.identityCalls++;assert.equal(actorId,ACTOR);assert.equal(options.authSource,"supabase");},
  async getProject(actorId,projectId){state.projectCalls++;assert.equal(actorId,ACTOR);assert.equal(projectId,PROJECT);return project?{id:PROJECT}:null;},
  async readWorkspaceDocument(actorId,projectId){state.readCalls++;return state.workspace;},
  async saveWorkspaceDocument(actorId,projectId,document,expectedRevision){
   state.saveCalls++;
   if(saveError)throw saveError;
   const current=state.workspace?.revision??0;
   if(current!==expectedRevision)throw new WorkspaceRevisionConflictError(expectedRevision,current);
   state.workspace={projectId,revision:current+1,document,updatedAt:"2026-12-06T12:00:00.000Z"};
   return state.workspace;
  }
 };
 return {api:createCorePostgresSeriesProductionApi({repository}),state};
}
const request=(method,path,body)=>({method,path,user:{id:ACTOR,email:"actor@example.test"},readJson:async()=>body});

test("series plan is saved in the project workspace with optimistic revision and read back durably",async()=>{
 const {api,state}=fixture();
 const saved=await api.handle(request("PUT",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`,{plan:plan(),expectedRevision:0}));
 assert.equal(saved.status,200);assert.equal(saved.body.backend,"postgres");assert.equal(saved.body.workspaceRevision,1);
 assert.deepEqual(saved.body.plan,plan());
 const read=await api.handle(request("GET",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`));
 assert.equal(read.status,200);assert.equal(read.body.workspaceRevision,1);assert.deepEqual(read.body.plan,plan());
 assert.equal(state.saveCalls,1);assert.equal(state.identityCalls,2);
});

test("series write preserves unrelated workspace documents and other series plans",async()=>{
 const {api,state}=fixture();
 state.workspace={projectId:PROJECT,revision:4,document:{creativeProjects:[{id:"creative-1"}],seriesProductionPlans:{"series-old":{id:"series-old",title:"Existing"}}}};
 const result=await api.handle(request("PUT",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`,{plan:plan(),expectedRevision:4}));
 assert.equal(result.status,200);assert.equal(result.body.workspaceRevision,5);
 assert.deepEqual(state.workspace.document.creativeProjects,[{id:"creative-1"}]);
 assert.equal(state.workspace.document.seriesProductionPlans["series-old"].title,"Existing");
 assert.equal(state.workspace.document.seriesProductionPlans[SERIES].title,"Northstar Stories");
 assert.equal(state.workspace.document.activeSeriesId,SERIES);
});

test("stale workspace revisions return 409 and never overwrite newer documents",async()=>{
 const {api,state}=fixture();
 state.workspace={projectId:PROJECT,revision:3,document:{seriesProductionPlans:{}}};
 const result=await api.handle(request("PUT",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`,{plan:plan(),expectedRevision:2}));
 assert.equal(result.status,409);assert.equal(result.body.error.code,"WORKSPACE_REVISION_CONFLICT");
 assert.equal(state.saveCalls,0);assert.equal(state.workspace.revision,3);
});

test("a missing or inaccessible project is not disclosed and cannot be written",async()=>{
 const {api,state}=fixture({project:false});
 const result=await api.handle(request("PUT",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`,{plan:plan(),expectedRevision:0}));
 assert.equal(result.status,404);assert.equal(state.saveCalls,0);assert.equal(state.readCalls,0);
});

test("series route rejects malformed IDs, plan identity mismatch and oversized plans",async()=>{
 const {api}=fixture();
 const badPath=await api.handle(request("GET","/api/core-postgres/projects/%E0%A4%A/series/x"));
 assert.equal(badPath.status,400);
 const wrong=await api.handle(request("PUT",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`,{plan:plan("another-series"),expectedRevision:0}));
 assert.equal(wrong.status,400);
 const oversized=plan();oversized.seasons=Array.from({length:21},(_,i)=>({id:"s"+i,episodes:[{id:"e"+i,scenes:[]}]}));
 const tooLarge=await api.handle(request("PUT",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`,{plan:oversized,expectedRevision:0}));
 assert.equal(tooLarge.status,400);
});

test("series endpoints require a verified actor and reject unsupported methods",async()=>{
 const {api}=fixture();
 const unauth=await api.handle({method:"GET",path:`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`});
 assert.equal(unauth.status,401);
 const unsupported=await api.handle(request("DELETE",`/api/core-postgres/projects/${PROJECT}/series/${SERIES}`));
 assert.equal(unsupported.status,405);
 assert.equal(await api.handle(request("GET","/api/not-this-route")),null);
});

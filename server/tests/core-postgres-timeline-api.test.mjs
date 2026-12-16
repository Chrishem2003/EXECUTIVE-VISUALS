import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresTimelineApi } from "../core-postgres-timeline-api.mjs";
import { WorkspaceRevisionConflictError } from "../core-postgres-project-repository.mjs";

const ACTOR="actor-1",PROJECT="project-1",TIMELINE="timeline-1";
function timeline(id=TIMELINE,projectId=PROJECT){return{id,projectId,name:"Northstar · Episode 1",revision:1,frameRate:{numerator:24,denominator:1},width:1920,height:1080,pixelAspectRatio:1,tracks:[{id:"picture",name:"Picture",kind:"video",enabled:true,locked:false,clips:[]}],markers:[{id:"scene-1",name:"Opening",start:{value:0,rate:1},duration:{value:60,rate:1}}],createdAt:"2026-12-06T10:00:00.000Z",updatedAt:"2026-12-06T10:00:00.000Z"};}
function fixture({project=true,saveError=null}={}){
 const state={workspace:null,saveCalls:0,identityCalls:0};
 const repository={
  async ensureActorIdentity(actor){state.identityCalls++;assert.equal(actor,ACTOR);},
  async getProject(actor,id){return project?{id}:null;},
  async readWorkspaceDocument(){return state.workspace;},
  async saveWorkspaceDocument(actor,id,document,expected){
   state.saveCalls++;if(saveError)throw saveError;
   const revision=state.workspace?.revision??0;
   if(revision!==expected)throw new WorkspaceRevisionConflictError(expected,revision);
   state.workspace={projectId:id,revision:revision+1,document,updatedAt:"2026-12-06T12:00:00.000Z"};return state.workspace;
  }
 };
 return{api:createCorePostgresTimelineApi({repository}),state};
}
const request=(method,path,body)=>({method,path,user:{id:ACTOR,email:"actor@example.test"},readJson:async()=>body});
const path=`/api/core-postgres/projects/${PROJECT}/timelines/${TIMELINE}`;

test("timeline is created, listed, read and updated with independent revision and workspace CAS",async()=>{
 const {api,state}=fixture();
 const first=await api.handle(request("PUT",path,{timeline:timeline(),expectedWorkspaceRevision:0}));
 assert.equal(first.status,200);assert.equal(first.body.workspaceRevision,1);assert.equal(first.body.timeline.revision,1);
 const list=await api.handle(request("GET",`/api/core-postgres/projects/${PROJECT}/timelines`));
 assert.equal(list.status,200);assert.equal(list.body.timelines.length,1);
 const read=await api.handle(request("GET",path));
 assert.deepEqual(read.body.timeline,first.body.timeline);
 const second=await api.handle(request("PUT",path,{timeline:{...timeline(),name:"Revised episode"},expectedWorkspaceRevision:1}));
 assert.equal(second.status,200);assert.equal(second.body.workspaceRevision,2);assert.equal(second.body.timeline.revision,2);
 assert.equal(second.body.timeline.name,"Revised episode");assert.equal(state.saveCalls,2);
});

test("timeline save preserves series plans and rejects stale workspace revisions",async()=>{
 const {api,state}=fixture();
 state.workspace={projectId:PROJECT,revision:5,document:{seriesProductionPlans:{"series-1":{id:"series-1"}},timelineDocuments:{}}};
 const stale=await api.handle(request("PUT",path,{timeline:timeline(),expectedWorkspaceRevision:4}));
 assert.equal(stale.status,409);assert.equal(state.saveCalls,0);
 const saved=await api.handle(request("PUT",path,{timeline:timeline(),expectedWorkspaceRevision:5}));
 assert.equal(saved.status,200);
 assert.deepEqual(state.workspace.document.seriesProductionPlans,{"series-1":{id:"series-1"}});
});

test("timeline API enforces project scope, authentication, shape and size boundaries",async()=>{
 const {api}=fixture({project:false});
 const missing=await api.handle(request("GET",path));
 assert.equal(missing.status,404);
 const unauth=await api.handle({method:"GET",path});
 assert.equal(unauth.status,401);
 const {api:valid}=fixture();
 const wrong=await valid.handle(request("PUT",path,{timeline:timeline("different"),expectedWorkspaceRevision:0}));
 assert.equal(wrong.status,400);
 const wrongProject=await valid.handle(request("PUT",path,{timeline:timeline(TIMELINE,"other-project"),expectedWorkspaceRevision:0}));
 assert.equal(wrongProject.status,400);
 const tooLarge=timeline();tooLarge.markers=Array.from({length:20001},(_,i)=>({id:"m"+i,name:"Marker",start:{value:i,rate:1},duration:{value:1,rate:1}}));
 const bounded=await valid.handle(request("PUT",path,{timeline:tooLarge,expectedWorkspaceRevision:0}));
 assert.equal(bounded.status,400);
});

test("timeline API ignores unrelated routes and rejects unsupported methods",async()=>{
 const {api}=fixture();
 assert.equal(await api.handle(request("GET","/api/other")),null);
 assert.equal((await api.handle(request("DELETE",path,{}))).status,405);
});

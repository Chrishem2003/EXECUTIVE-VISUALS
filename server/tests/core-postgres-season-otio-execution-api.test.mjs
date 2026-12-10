import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresSeasonOtioConformExecutionApi } from "../core-postgres-season-otio-execution-api.mjs";

const ACTOR="actor-1",PROJECT="project-1",SERIES="series-1",SEASON="season-1";
const applyPath=`/api/core-postgres/projects/${PROJECT}/series/${SERIES}/seasons/${SEASON}/otio-conform/apply`;
const revisionsPath=`/api/core-postgres/projects/${PROJECT}/series/${SERIES}/seasons/${SEASON}/otio-conform/revisions`;
const revisionPath=revisionsPath+"/revision-1";
const latestVerifiedPath=revisionsPath+"/latest-verified";
const VALID_TIMELINE={OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:[]}]}};
function fixture({project=true,applyResult={revision:{id:"revision-1"},duplicate:false},error=null,latestVerified=null}={}){
 const calls=[];
 const repository={
  async ensureActorIdentity(actor,options){calls.push(["identity",actor,options.authSource]);},
  async getProject(actor,id){calls.push(["project",actor,id]);return project?{id}:null;}
 };
 const service={async apply(input){calls.push(["apply",input]);if(error)throw error;return applyResult;}};
 const revisionStore={async list(input){calls.push(["list",input]);return[{id:"revision-1",revision:1,checksum:"a".repeat(64)}];},async get(input){calls.push(["get",input]);return input.revisionId==="revision-1"?{id:"revision-1",seriesId:SERIES,seasonId:SEASON,otioSnapshot:{OTIO_SCHEMA:"Timeline.1"}}:null;},async getLatestVerified(input){calls.push(["latestVerified",input]);if(latestVerified instanceof Error)throw latestVerified;return latestVerified??{integrity:{valid:true,revisionCount:1,latestRevisionId:"revision-1",latestRevision:1},revision:{id:"revision-1",revision:1,otioSnapshot:{OTIO_SCHEMA:"Timeline.1"}}};}};
 return {api:createCorePostgresSeasonOtioConformExecutionApi({service,revisionStore,repository}),calls};
}
const req=(method,path,body)=>({method,path,user:{id:ACTOR,email:"actor@example.test"},readJson:async()=>body});

test("approved conform application uses authenticated actor and exact route scope",async()=>{
 const {api,calls}=fixture();
 const body={approvalId:"approval-1",importedTimeline:VALID_TIMELINE,expectedParentRevisionId:null,idempotencyKey:"apply-1"};
 const result=await api.handle(req("POST",applyPath,body));
 assert.equal(result.status,201);assert.equal(result.body.backend,"postgres");
 const call=calls.find(item=>item[0]==="apply")[1];
 assert.deepEqual(call,{actorId:ACTOR,projectId:PROJECT,seriesId:SERIES,seasonId:SEASON,...body});
});

test("exact replay returns 200 and revision history is project-scoped",async()=>{
 const replay=fixture({applyResult:{revision:{id:"revision-1"},duplicate:true}});
 const result=await replay.api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline:VALID_TIMELINE,idempotencyKey:"apply-1"}));
 assert.equal(result.status,200);assert.equal(result.body.duplicate,true);
 const history=await replay.api.handle(req("GET",revisionsPath));
 assert.equal(history.status,200);assert.deepEqual(history.body.revisions,[{id:"revision-1",revision:1,checksum:"a".repeat(64)}]);
 assert.deepEqual(replay.calls.find(item=>item[0]==="list")[1],{actorId:ACTOR,projectId:PROJECT,seriesId:SERIES,seasonId:SEASON,limit:50});
});

test("missing projects and unauthenticated actors are rejected before execution",async()=>{
 const missing=fixture({project:false});
 const result=await missing.api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline:{},idempotencyKey:"apply-2"}));
 assert.equal(result.status,404);assert.equal(missing.calls.some(item=>item[0]==="apply"),false);
 const unauth=await missing.api.handle({method:"GET",path:revisionsPath});
 assert.equal(unauth.status,401);
});

test("service errors map to safe HTTP statuses and malformed inputs fail closed",async()=>{
 const stale=fixture({error:Object.assign(new Error("Stale source"),{code:"OTIO_APPROVAL_STALE"})});
 const conflict=await stale.api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline:VALID_TIMELINE,idempotencyKey:"apply-3"}));
 assert.equal(conflict.status,409);assert.equal(conflict.body.error.code,"OTIO_APPROVAL_STALE");
 const bad=fixture();
 const invalid=await bad.api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline:{},idempotencyKey:"apply-4",expectedParentRevisionId:42}));
 assert.equal(invalid.status,400);assert.equal(bad.calls.some(item=>item[0]==="apply"),false);
});

test("revision and approval idempotency conflicts map to HTTP 409 without leaking internal details",async()=>{
 for(const code of ["OTIO_REVISION_IDEMPOTENCY_CONFLICT","OTIO_APPROVAL_IDEMPOTENCY_CONFLICT"]){
  const {api}=fixture({error:Object.assign(new Error("This key was already used for a different conform payload."),{code})});
  const result=await api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline:VALID_TIMELINE,idempotencyKey:"apply-conflict"}));
  assert.equal(result.status,409,code);
  assert.equal(result.body.error.code,code);
  assert.equal(result.body.error.message,"This key was already used for a different conform payload.");
 }
});

test("oversized OTIO snapshots are rejected before expensive conform execution",async()=>{
 const oversized=fixture();
 const timeline={OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[]},metadata:{payload:"x".repeat(20*1024*1024)}};
 const result=await oversized.api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline:timeline,idempotencyKey:"large-payload"}));
 assert.equal(result.status,413);
 assert.equal(result.body.error.code,"OTIO_TIMELINE_TOO_LARGE");
 assert.equal(oversized.calls.some(item=>item[0]==="apply"),false);
});

test("missing, non-object and malformed OTIO envelopes are rejected before conform execution",async()=>{
 const invalid=[
  undefined,null,[],"Timeline.1",
  {OTIO_SCHEMA:"Timeline.2",tracks:{OTIO_SCHEMA:"Stack.1",children:[]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Track.1",children:[]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:"not-an-array"}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Clip.1",children:[]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1"}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.invalid",children:[]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:[null]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:["Clip.1"]}]}},
  {OTIO_SCHEMA:"Timeline.1",tracks:{OTIO_SCHEMA:"Stack.1",children:[{OTIO_SCHEMA:"Track.1",children:[{}]}]}}
 ];
 for(const importedTimeline of invalid){
  const {api,calls}=fixture();
  const result=await api.handle(req("POST",applyPath,{approvalId:"approval-1",importedTimeline,idempotencyKey:"invalid-payload"}));
  assert.equal(result.status,400);
  assert.equal(result.body.error.code,"OTIO_EXECUTION_INPUT_INVALID");
  assert.equal(calls.some(item=>item[0]==="apply"),false);
 }
});

test("unrelated paths are ignored and unsupported methods are rejected",async()=>{
 const {api}=fixture();
 assert.equal(await api.handle(req("GET","/api/other")),null);
 const result=await api.handle(req("DELETE",applyPath,{}));
 assert.equal(result.status,405);
});


test("revision history list returns metadata while individual retrieval returns the saved OTIO snapshot",async()=>{
 const {api,calls}=fixture();
 const history=await api.handle(req("GET",revisionsPath));
 assert.equal(history.status,200);
 assert.equal(history.body.revisions[0].checksum,"a".repeat(64));
 assert.equal("otioSnapshot" in history.body.revisions[0],false);
 const detail=await api.handle(req("GET",revisionPath));
 assert.equal(detail.status,200);
 assert.equal(detail.body.revision.otioSnapshot.OTIO_SCHEMA,"Timeline.1");
 assert.deepEqual(calls.find(item=>item[0]==="get")[1],{actorId:ACTOR,projectId:PROJECT,revisionId:"revision-1"});
});

test("revision detail rejects cross-series or cross-season identifiers and unknown revisions",async()=>{
 const {api}=fixture();
 const other=await api.handle(req("GET",revisionsPath+"/unknown"));
 assert.equal(other.status,404);
 const wrongSeries=await api.handle(req("GET",revisionsPath.replace("/series/"+SERIES+"/","/series/other-series/")+"/revision-1"));
 assert.equal(wrongSeries.status,404);
});


test("latest verified revision endpoint returns integrity evidence and the authoritative saved snapshot",async()=>{
 const {api,calls}=fixture();
 const result=await api.handle(req("GET",latestVerifiedPath));
 assert.equal(result.status,200);
 assert.equal(result.body.backend,"postgres");
 assert.deepEqual(result.body.integrity,{valid:true,revisionCount:1,latestRevisionId:"revision-1",latestRevision:1});
 assert.equal(result.body.revision.otioSnapshot.OTIO_SCHEMA,"Timeline.1");
 assert.deepEqual(calls.find(item=>item[0]==="latestVerified")[1],{actorId:ACTOR,projectId:PROJECT,seriesId:SERIES,seasonId:SEASON});
});

test("latest verified endpoint represents an empty history without inventing a revision",async()=>{
 const {api}=fixture({latestVerified:{integrity:{valid:true,revisionCount:0,latestRevisionId:null,latestRevision:0},revision:null}});
 const result=await api.handle(req("GET",latestVerifiedPath));
 assert.equal(result.status,200);
 assert.equal(result.body.integrity.valid,true);
 assert.equal(result.body.integrity.revisionCount,0);
 assert.equal(result.body.revision,null);
});

test("latest verified endpoint fails closed when integrity verification exceeds safe bounds",async()=>{
 const {api}=fixture({latestVerified:Object.assign(new Error("History exceeds safe verification bounds."),{code:"OTIO_REVISION_HISTORY_LIMIT_EXCEEDED"})});
 const result=await api.handle(req("GET",latestVerifiedPath));
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"OTIO_REVISION_HISTORY_LIMIT_EXCEEDED");
});

import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresSeasonOtioApprovalApi } from "../core-postgres-season-otio-approval-api.mjs";

const user={id:"owner-1",email:"owner@example.invalid"};
const plan={
 schemaVersion:1,kind:"executive_visuals.season_otio_conform_plan",sourceRevisionMatches:true,
 sourceRevisionVerified:true,actionCount:1,actions:[{id:"restore_missing_shot:shot-1",kind:"restore_missing_shot",shotId:"shot-1",requiresHumanDecision:false,automaticallyApplicable:false}],
 blockers:[],eligibleForApproval:true,approvalRequired:true,requiresHumanReview:true,executionMode:"preview_only",
 applied:false,mediaImported:false,providerSubmitted:false,creditsReserved:false,publicationApproved:false
};
function fixture({project=true,store={}}={}){
 const calls=[];
 const repository={
  async ensureActorIdentity(...args){calls.push(["identity",...args]);},
  async getProject(actor,id){calls.push(["project",actor,id]);return project?{id}:null;}
 };
 const approval={id:"approval-1",projectId:"project-1",status:"approved"};
 const actions={
  async list(input){calls.push(["list",input]);return [approval];},
  async create(input){calls.push(["create",input]);return {approval,duplicate:false};},
  async get(input){calls.push(["get",input]);return approval;},
  async consume(input){calls.push(["consume",input]);return approval;},
  async revoke(input){calls.push(["revoke",input]);return approval;}
 };
 return {api:createCorePostgresSeasonOtioApprovalApi({store:{...actions,...store},repository}),calls};
}
const request=(method,path,body)=>({method,path,user,readJson:async()=>body});

test("approval API returns null for unrelated routes and requires authentication",async()=>{
 const {api}=fixture();
 assert.equal(await api.handle(request("GET","/api/health")),null);
 const denied=await api.handle({method:"GET",path:"/api/core-postgres/projects/project-1/season-otio-approvals",user:null,readJson:async()=>({})});
 assert.equal(denied.status,401);
});

test("approval API lists and reads approvals only inside an accessible project",async()=>{
 const {api,calls}=fixture();
 const list=await api.handle(request("GET","/api/core-postgres/projects/project-1/season-otio-approvals"));
 assert.equal(list.status,200);
 assert.equal(list.body.approvals.length,1);
 const get=await api.handle(request("GET","/api/core-postgres/projects/project-1/season-otio-approvals/approval-1"));
 assert.equal(get.status,200);
 assert.ok(calls.some(call=>call[0]==="identity"));
 assert.ok(calls.some(call=>call[0]==="get"));
 const hidden=fixture({project:false});
 assert.equal((await hidden.api.handle(request("GET","/api/core-postgres/projects/project-1/season-otio-approvals"))).status,404);
});

test("approval API validates and creates a complete conform approval",async()=>{
 const {api,calls}=fixture();
 const created=await api.handle(request("POST","/api/core-postgres/projects/project-1/season-otio-approvals",{
  seriesId:"series-1",seasonId:"season-1",sourceRevisionToken:"revision-1",idempotencyKey:"request-1",plan
 }));
 assert.equal(created.status,201);
 assert.equal(calls.find(call=>call[0]==="create")[1].actorId,user.id);
 assert.equal(calls.find(call=>call[0]==="create")[1].projectId,"project-1");
 assert.equal((await api.handle(request("POST","/api/core-postgres/projects/project-1/season-otio-approvals",null))).status,400);
});

test("approval API prevents standalone consumption so approval and saved conform revision remain atomic",async()=>{
 const {api,calls}=fixture();
 const result=await api.handle(request("POST","/api/core-postgres/projects/project-1/season-otio-approvals/approval-1/consume"));
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"OTIO_APPROVAL_REQUIRES_ATOMIC_APPLY");
 assert.equal(calls.some(call=>call[0]==="consume"),false);
});

test("approval API permits revocation but keeps conform consumption inside revision persistence",async()=>{
 const {api,calls}=fixture();
 assert.equal((await api.handle(request("POST","/api/core-postgres/projects/project-1/season-otio-approvals/approval-1/revoke"))).status,200);
 assert.ok(calls.some(call=>call[0]==="revoke"));
 assert.equal(calls.some(call=>call[0]==="consume"),false);
});

test("approval API maps permissions, stale idempotency and unavailable storage safely",async()=>{
 const denied=fixture({store:{async create(){const error=new Error("denied");error.code="42501";throw error;}}});
 const payload={seriesId:"s",seasonId:"z",sourceRevisionToken:"r",idempotencyKey:"k",plan};
 assert.equal((await denied.api.handle(request("POST","/api/core-postgres/projects/project-1/season-otio-approvals",payload))).status,403);
 const conflict=fixture({store:{async create(){const error=new Error("key conflict");error.code="OTIO_APPROVAL_IDEMPOTENCY_CONFLICT";throw error;}}});
 assert.equal((await conflict.api.handle(request("POST","/api/core-postgres/projects/project-1/season-otio-approvals",payload))).status,409);
 const disabled=createCorePostgresSeasonOtioApprovalApi({});
 assert.equal((await disabled.handle(request("GET","/api/core-postgres/projects/project-1/season-otio-approvals"))).status,503);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCreativeCorrectionExecutor } from "../creative-correction-executor.mjs";
import { prepareCreativeCorrectionApproval } from "../creative-correction-approval.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000",project="423e4567-e89b-42d3-a456-426614174000",timelineId="523e4567-e89b-42d3-a456-426614174000",commandId="623e4567-e89b-42d3-a456-426614174000";
const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stable(value[k])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stable(value)).digest("hex");
function fixture(){
 const doc={width:1280,height:720,frameRate:{numerator:24,denominator:1},tracks:[{id:"picture",kind:"video",enabled:true,locked:false,clips:[{id:"clip-1",assetId:"asset-1",enabled:true,timelineStart:{value:0,rate:1},duration:{value:240,rate:24},sourceRange:{start:{value:0,rate:24},duration:{value:240,rate:24}}}]}],markers:[],metadata:{}};
 let current={id:timelineId,ownerId:owner,projectId:project,revision:8,timeline:doc};const updates=[];
 const timelines={async get(){return structuredClone(current);},async update(input){updates.push(input);if(input.expectedRevision!==current.revision)throw Object.assign(new Error("stale"),{code:"CLOUD_TIMELINE_REVISION_CONFLICT"});current={...current,revision:current.revision+1,timeline:structuredClone(input.timeline)};return structuredClone(current);}};
 const evidence={code:"BLACK_AT_END",severity:"warning",assetId:"asset-1",clipId:"clip-1",trackId:"picture",sourceRange:{startSeconds:8,endSeconds:10},timelineRange:{startSeconds:8,endSeconds:10,startFrame:192,endFrame:240}};
 const plan={schemaVersion:1,timelineRevision:8,sourceAssetId:"asset-1",kind:"inspect_black_tail",title:"Review ending black interval",action:"Review ending",risk:"medium",reason:"Test",evidence,executionMode:"proposal_only",mutations:[],requiresHumanApproval:true,reinspectionRequired:true};
 plan.planFingerprint=digest(plan);
 const approval={actorId:owner,approvalId:"approval-1",approvedAt:"2026-12-31T10:00:00.000Z"};
 const preflight=prepareCreativeCorrectionApproval({plan,timeline:{...doc,id:timelineId,projectId:project,revision:8},approval});
 const body={ownerId:owner,timelineId,plan,approval,receiptFingerprint:preflight.receiptFingerprint,executionAuthorization:{actorId:owner,confirmation:"EXECUTE_APPROVED_CORRECTION"},command:{type:"trim_clip_tail",commandId,clipId:"clip-1",assetId:"asset-1",newDurationFrames:192}};
 return {timelines,updates,body,get current(){return current;}};
}
const fixedNow=()=>Date.parse("2026-12-31T10:00:00.000Z");
const create=f=>createCreativeCorrectionExecutor({timelines:f.timelines,authorize:async()=>true,now:fixedNow});

test("executes an explicitly authorized, fingerprinted tail trim and records entity-level undo data",async()=>{
 const f=fixture(),result=await create(f).execute(f.body);
 assert.equal(result.status,"executed");assert.equal(result.revision,9);
 assert.equal(result.clip.duration.value,192);assert.equal(result.historyOperation.changes[0].before.clip.duration.value,240);
 assert.equal(f.current.timeline.metadata.creativeCorrectionHistory.length,1);
 assert.equal(f.current.timeline.metadata.creativeCorrectionCommands[0].commandId,commandId);
});
test("replays the same command without a second timeline write",async()=>{
 const f=fixture(),executor=create(f);await executor.execute(f.body);
 const replay=await executor.execute(f.body);
 assert.equal(replay.idempotentReplay,true);assert.equal(f.updates.length,1);
});
test("rejects command ID reuse with a different command fingerprint",async()=>{
 const f=fixture(),executor=create(f);await executor.execute(f.body);
 const changed={...f.body,command:{...f.body.command,newDurationFrames:180}};
 await assert.rejects(()=>executor.execute(changed),e=>e.code==="CORRECTION_IDEMPOTENCY_CONFLICT");
});
test("requires separate explicit execution authorization",async()=>{
 const f=fixture();f.body.executionAuthorization={actorId:owner,authorizedAt:"2026-12-31T10:00:00.000Z",confirmation:"APPROVE"};
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_EXECUTION_AUTHORIZATION_REQUIRED");
});
test("rejects approval by an actor other than the authenticated editor",async()=>{
 const f=fixture();f.body.approval={...f.body.approval,actorId:"223e4567-e89b-42d3-a456-426614174000"};
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_APPROVER_MISMATCH");
});
test("rejects a stale approval receipt",async()=>{
 const f=fixture();f.body.receiptFingerprint="f".repeat(64);
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_RECEIPT_MISMATCH");
});
test("rejects a trim that would remove content before the reviewed black interval",async()=>{
 const f=fixture();f.body.command={...f.body.command,newDurationFrames:210};
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_TRIM_RANGE_INVALID");
});
test("rejects locked tracks and non-allowlisted proposal kinds",async()=>{
 const f=fixture();f.current.timeline.tracks[0].locked=true;
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_TARGET_NOT_EDITABLE");
 const g=fixture();g.body.plan={...g.body.plan,evidence:{...g.body.plan.evidence,code:"AUDIO_CLIPPING"}};delete g.body.plan.planFingerprint;g.body.plan.planFingerprint=digest(g.body.plan);
 const preflight=prepareCreativeCorrectionApproval({plan:g.body.plan,timeline:{...g.current.timeline.timeline,id:timelineId,projectId:null,revision:8},approval:g.body.approval});
 g.body.receiptFingerprint=preflight.receiptFingerprint;
 await assert.rejects(()=>create(g).execute(g.body),e=>e.code==="CORRECTION_COMMAND_NOT_ALLOWED");
});
test("rejects execution confirmation from a different authenticated actor",async()=>{
 const f=fixture();f.body.executionAuthorization={...f.body.executionAuthorization,actorId:"223e4567-e89b-42d3-a456-426614174000"};
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_EXECUTION_AUTHORIZATION_REQUIRED");
});
test("requires editor authorization before applying a correction",async()=>{
 const f=fixture(),executor=createCreativeCorrectionExecutor({timelines:f.timelines,authorize:async()=>false,now:fixedNow});
 await assert.rejects(()=>executor.execute(f.body),e=>e.code==="CLOUD_TIMELINE_ACCESS_DENIED");
 assert.equal(f.updates.length,0);
});

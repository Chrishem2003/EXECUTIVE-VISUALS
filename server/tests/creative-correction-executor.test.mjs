import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCreativeCorrectionExecutor } from "../creative-correction-executor.mjs";
import { prepareCreativeCorrectionApproval } from "../creative-correction-approval.mjs";
import { issueCreativeCorrectionApprovalToken } from "../creative-correction-approval-token.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000",project="423e4567-e89b-42d3-a456-426614174000",timelineId="523e4567-e89b-42d3-a456-426614174000",commandId="623e4567-e89b-42d3-a456-426614174000",approvalSecret="test-only-approval-signing-secret-123456789";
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
 const approvalToken=issueCreativeCorrectionApprovalToken({approval,receiptFingerprint:preflight.receiptFingerprint,plan,timeline:{id:timelineId,projectId:project,revision:8},ownerId:owner,secret:approvalSecret,now:fixedNow});
 const body={ownerId:owner,timelineId,plan,approval,approvalToken,receiptFingerprint:preflight.receiptFingerprint,executionAuthorization:{actorId:owner,confirmation:"EXECUTE_APPROVED_CORRECTION"},command:{type:"trim_clip_tail",commandId,clipId:"clip-1",assetId:"asset-1",newDurationFrames:192}};
 return {timelines,updates,body,get current(){return current;}};
}
const fixedNow=()=>Date.parse("2026-12-31T10:00:00.000Z");
const create=f=>createCreativeCorrectionExecutor({timelines:f.timelines,authorize:async()=>true,approvalSecret,now:fixedNow});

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
test("rejects a server-signed approval token issued to a different editor",async()=>{
 const f=fixture(),other="223e4567-e89b-42d3-a456-426614174000";
 const otherApproval={...f.body.approval,actorId:other};
 const preflight=prepareCreativeCorrectionApproval({plan:f.body.plan,timeline:{...f.current.timeline,id:timelineId,projectId:project,revision:8},approval:otherApproval});
 f.body.receiptFingerprint=preflight.receiptFingerprint;
 f.body.approvalToken=issueCreativeCorrectionApprovalToken({approval:otherApproval,receiptFingerprint:preflight.receiptFingerprint,plan:f.body.plan,timeline:{id:timelineId,projectId:project,revision:8},ownerId:other,secret:approvalSecret,now:fixedNow});
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_APPROVAL_TOKEN_SCOPE_MISMATCH");
});
test("rejects a stale approval receipt",async()=>{
 const f=fixture();f.body.receiptFingerprint="f".repeat(64);
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_APPROVAL_TOKEN_SCOPE_MISMATCH");
});
test("rejects a trim that would remove content before the reviewed black interval",async()=>{
 const f=fixture();f.body.command={...f.body.command,newDurationFrames:210};
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_TRIM_RANGE_INVALID");
});
test("rejects locked tracks and non-allowlisted proposal kinds",async()=>{
 const f=fixture();f.current.timeline.tracks[0].locked=true;
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_TARGET_NOT_EDITABLE");
 const g=fixture();g.body.plan={...g.body.plan,evidence:{...g.body.plan.evidence,code:"AUDIO_CLIPPING"}};delete g.body.plan.planFingerprint;g.body.plan.planFingerprint=digest(g.body.plan);
 const preflight=prepareCreativeCorrectionApproval({plan:g.body.plan,timeline:{...g.current.timeline,id:timelineId,projectId:project,revision:8},approval:g.body.approval});
 g.body.receiptFingerprint=preflight.receiptFingerprint;
 g.body.approvalToken=issueCreativeCorrectionApprovalToken({approval:g.body.approval,receiptFingerprint:preflight.receiptFingerprint,plan:g.body.plan,timeline:{id:timelineId,projectId:project,revision:8},ownerId:owner,secret:approvalSecret,now:fixedNow});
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

test("undo restores the exact prior clip with a separately confirmed, revision-checked operation",async()=>{
 const f=fixture(),executor=create(f);await executor.execute(f.body);
 const undoId="723e4567-e89b-42d3-a456-426614174000";
 const result=await executor.undo({ownerId:owner,timelineId,commandId,undoId,executionAuthorization:{actorId:owner,confirmation:"UNDO_APPROVED_CORRECTION"}});
 assert.equal(result.status,"undone");assert.equal(result.revision,10);
 assert.equal(result.clip.duration.value,240);
 assert.equal(f.current.timeline.metadata.creativeCorrectionHistory.length,2);
 assert.equal(f.current.timeline.metadata.creativeCorrectionUndos[0].commandId,commandId);
});
test("undo replays idempotently and never writes twice",async()=>{
 const f=fixture(),executor=create(f);await executor.execute(f.body);
 const args={ownerId:owner,timelineId,commandId,undoId:"723e4567-e89b-42d3-a456-426614174000",executionAuthorization:{actorId:owner,confirmation:"UNDO_APPROVED_CORRECTION"}};
 await executor.undo(args);const replay=await executor.undo(args);
 assert.equal(replay.idempotentReplay,true);assert.equal(f.updates.length,2);
});
test("undo refuses to overwrite a clip edited after the correction",async()=>{
 const f=fixture(),executor=create(f);await executor.execute(f.body);
 f.current.timeline.tracks[0].clips[0].opacity=0.5;
 await assert.rejects(()=>executor.undo({ownerId:owner,timelineId,commandId,undoId:"723e4567-e89b-42d3-a456-426614174000",executionAuthorization:{actorId:owner,confirmation:"UNDO_APPROVED_CORRECTION"}}),e=>e.code==="CORRECTION_UNDO_STALE");
 assert.equal(f.updates.length,1);
});
test("undo requires a separate authenticated confirmation",async()=>{
 const f=fixture(),executor=create(f);await executor.execute(f.body);
 await assert.rejects(()=>executor.undo({ownerId:owner,timelineId,commandId,undoId:"723e4567-e89b-42d3-a456-426614174000",executionAuthorization:{actorId:owner,confirmation:"EXECUTE_APPROVED_CORRECTION"}}),e=>e.code==="CORRECTION_UNDO_AUTHORIZATION_REQUIRED");
});

test("trims using the source asset frame rate rather than assuming the timeline frame rate",async()=>{
 const f=fixture(),clip=f.current.timeline.tracks[0].clips[0];
 clip.sourceRange={start:{value:0,rate:30},duration:{value:300,rate:30}};
 const result=await create(f).execute(f.body);
 assert.equal(result.clip.duration.value,192);
 assert.equal(result.clip.duration.rate,24);
 assert.equal(result.clip.sourceRange.duration.value,240);
 assert.equal(result.clip.sourceRange.duration.rate,30);
});
test("refuses automatic tail trim on retimed clips until a speed-aware correction is explicitly supported",async()=>{
 const f=fixture();f.current.timeline.tracks[0].clips[0].speed=2;
 await assert.rejects(()=>create(f).execute(f.body),e=>e.code==="CORRECTION_TRIM_SPEED_UNSUPPORTED");
 assert.equal(f.updates.length,0);
});
function audioFixture(){
 const f=fixture(),clip=f.current.timeline.tracks[0].clips[0],evidence=f.body.plan.evidence;
 f.current.timeline.tracks[0].kind="audio";
 clip.gainDb=0;
 f.body.plan.evidence={...evidence,code:"AUDIO_CLIPPING",trackKind:"audio",sourceRange:{startSeconds:0,endSeconds:10},timelineRange:{startSeconds:0,endSeconds:10,startFrame:0,endFrame:240}};
 delete f.body.plan.planFingerprint;
 f.body.plan.planFingerprint=digest(f.body.plan);
 const preflight=prepareCreativeCorrectionApproval({plan:f.body.plan,timeline:{...f.current.timeline,id:timelineId,projectId:project,revision:8},approval:f.body.approval});
 f.body.receiptFingerprint=preflight.receiptFingerprint;
 f.body.approvalToken=issueCreativeCorrectionApprovalToken({approval:f.body.approval,receiptFingerprint:preflight.receiptFingerprint,plan:f.body.plan,timeline:{id:timelineId,projectId:project,revision:8},ownerId:owner,secret:approvalSecret,now:fixedNow});
 f.body.command={type:"set_clip_gain_db",commandId,clipId:"clip-1",assetId:"asset-1",newGainDb:-6};
 return f;
}
test("reduces gain on an explicitly approved, mapped audio track and records undo history",async()=>{
 const f=audioFixture(),result=await create(f).execute(f.body);
 assert.equal(result.status,"executed");
 assert.equal(result.clip.gainDb,-6);
 assert.equal(result.historyOperation.label,"Reduce reviewed audio clip gain");
 assert.equal(f.current.timeline.metadata.creativeCorrectionHistory[0].changes[0].before.clip.gainDb,0);
 assert.equal(f.current.timeline.metadata.creativeCorrectionHistory[0].changes[0].after.clip.gainDb,-6);
});
test("refuses gain increases, invalid gain ranges and video-track gain commands",async()=>{
 const increase=audioFixture();increase.body.command.newGainDb=3;
 await assert.rejects(()=>create(increase).execute(increase.body),e=>e.code==="CORRECTION_GAIN_INVALID");
 const invalid=audioFixture();invalid.body.command.newGainDb=-61;
 await assert.rejects(()=>create(invalid).execute(invalid.body),e=>e.code==="CORRECTION_GAIN_INVALID");
 const video=audioFixture();video.current.timeline.tracks[0].kind="video";
 await assert.rejects(()=>create(video).execute(video.body),e=>e.code==="CORRECTION_GAIN_TRACK_INVALID");
});

test("executor rejects client-invented approvals without a server-signed approval token",async()=>{
 const f=fixture();delete f.body.approvalToken;
 await assert.rejects(()=>create(f).execute(f.body),error=>error.code==="CORRECTION_APPROVAL_TOKEN_REQUIRED");
 assert.equal(f.updates.length,0);
});

test("refuses to trim through content when a black interval is not at the clip tail",async()=>{
 const f=fixture();
 f.body.plan.evidence.timelineRange={startSeconds:4,endSeconds:5,startFrame:96,endFrame:120};
 delete f.body.plan.planFingerprint;f.body.plan.planFingerprint=digest(f.body.plan);
 const preflight=prepareCreativeCorrectionApproval({plan:f.body.plan,timeline:{...f.current.timeline,id:timelineId,projectId:project,revision:8},approval:f.body.approval});
 f.body.receiptFingerprint=preflight.receiptFingerprint;
 f.body.approvalToken=issueCreativeCorrectionApprovalToken({approval:f.body.approval,receiptFingerprint:preflight.receiptFingerprint,plan:f.body.plan,timeline:{id:timelineId,projectId:project,revision:8},ownerId:owner,secret:approvalSecret,now:fixedNow});
 await assert.rejects(()=>create(f).execute(f.body),error=>error.code==="CORRECTION_TRIM_NOT_AT_TAIL");
 assert.equal(f.updates.length,0);
});

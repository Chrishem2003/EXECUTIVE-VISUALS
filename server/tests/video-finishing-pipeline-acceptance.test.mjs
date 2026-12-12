import test from "node:test";
import assert from "node:assert/strict";
import {createVideoFinishingPipeline} from "../video-finishing-pipeline.mjs";
import {createVideoFinishingOutputAcceptanceContract} from "../video-finishing-output-acceptance.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const sourceId="33333333-3333-4333-8333-333333333333";
const outputId="44444444-4444-4444-8444-444444444444";
const sourceHash="a".repeat(64),outputHash="b".repeat(64);
const asset=(id,sha256,{width=1920,height=1080,fps="30/1",transfer="bt709",duration="8.0"}={})=>({
 id,ownerId,projectId,sha256,mediaType:"video/mp4",derivativeOf:id===sourceId?undefined:sourceId,
 metadata:{probe:{format:{duration},streams:[{codec_type:"video",width,height,avg_frame_rate:fps,color_transfer:transfer}]}}
});
const source=asset(sourceId,sourceHash);
const contract=createVideoFinishingOutputAcceptanceContract({
 step:{id:"upscale",kind:"upscale",provider:"runway",config:{resolution:"4k",model:"magnific_video_upscaler_creative"}},
 sourceEvidence:{durationSeconds:8,width:1920,height:1080,frameRate:30,dynamicRange:"sdr"}
});
const plan={pipelineId:"accepted-finishing-pipeline",sourceAsset:source,outputAcceptanceContracts:[contract],steps:[
 {id:"upscale",kind:"upscale",adapter:"upscale-adapter",capability:"video.upscale",remote:false,estimatedCostMicros:0,config:{resolution:"4k"}}
]};
function output({width=4096,height=2304,fps="30/1",transfer="bt709",duration="8.0"}={}){
 return {
  ...asset(outputId,outputHash,{width,height,fps,transfer,duration}),derivativeOf:sourceId,
  lineage:{sourceAssetId:sourceId,sourceSha256:sourceHash,outputAssetId:outputId,outputSha256:outputHash}
 };
}
function harness(makeOutput=()=>output()){
 const records=new Map(),calls=[];
 const pipeline=createVideoFinishingPipeline({
  resolveAdapter:async()=>({status:"ready",remote:false,capabilities:["video.upscale"]}),
  checkpoints:{get:async(p,s)=>records.get(p+":"+s)||null,save:async record=>records.set(record.pipelineId+":"+record.stepId,record)},
  executeStep:async()=>{calls.push("execute");return makeOutput();}
 });
 return {pipeline,records,calls};
}

test("pipeline accepts a verified private derivative and persists acceptance with its checkpoint",async()=>{
 const {pipeline,records,calls}=harness();
 const result=await pipeline.run(plan,{});
 assert.equal(result.status,"completed");
 assert.equal(result.steps[0].acceptance.accepted,true);
 assert.equal(result.steps[0].acceptance.nextStageAllowed,true);
 assert.equal(records.get("accepted-finishing-pipeline:upscale").acceptance.accepted,true);
 assert.equal(calls.length,1);
});

test("pipeline rejects an invalid derivative before checkpointing or allowing a downstream stage",async()=>{
 const {pipeline,records,calls}=harness(()=>output({width:3840,height:2160}));
 await assert.rejects(()=>pipeline.run(plan,{}),error=>error.code==="VIDEO_PIPELINE_OUTPUT_ACCEPTANCE_FAILED"&&error.failures.some(item=>item.code==="upscale_dimensions_mismatch"));
 assert.equal(records.size,0);
 assert.equal(calls.length,1);
});

test("pipeline requires a contract for every finishing stage when acceptance mode is enabled",async()=>{
 const {pipeline,calls}=harness();
 const missing={...plan,outputAcceptanceContracts:[]};
 await assert.rejects(()=>pipeline.run(missing,{}),error=>error.code==="VIDEO_PIPELINE_ACCEPTANCE_CONTRACT_MISSING");
 assert.equal(calls.length,0);
});

test("pipeline rejects contract-to-step stage mismatch before provider execution",async()=>{
 const {pipeline,calls}=harness();
 const wrong={...contract,stage:"hdr"};
 await assert.rejects(()=>pipeline.run({...plan,outputAcceptanceContracts:[wrong]},{}),error=>error.code==="VIDEO_PIPELINE_ACCEPTANCE_CONTRACT_INVALID");
 assert.equal(calls.length,0);
});

test("pipeline revalidates checkpoint evidence before reuse",async()=>{
 const {pipeline,records,calls}=harness();
 await pipeline.run(plan,{});
 const record=records.get("accepted-finishing-pipeline:upscale");
 records.set("accepted-finishing-pipeline:upscale",{...record,outputAsset:output({width:3840,height:2160})});
 await assert.rejects(()=>pipeline.run(plan,{}),error=>error.code==="VIDEO_PIPELINE_OUTPUT_ACCEPTANCE_FAILED");
 assert.equal(calls.length,1);
});

test("pipeline refuses a legacy checkpoint with no acceptance receipt in acceptance mode",async()=>{
 const {pipeline,records,calls}=harness();
 await pipeline.run(plan,{});
 const record=records.get("accepted-finishing-pipeline:upscale");
 records.set("accepted-finishing-pipeline:upscale",{...record,acceptance:null});
 await assert.rejects(()=>pipeline.run(plan,{}),error=>error.code==="VIDEO_PIPELINE_CHECKPOINT_ACCEPTANCE_MISSING");
 assert.equal(calls.length,1);
});

import test from "node:test";
import assert from "node:assert/strict";
import {createVideoFinishingOutputAcceptanceContract,validateVideoFinishingDerivative} from "../video-finishing-output-acceptance.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const sourceId="33333333-3333-4333-8333-333333333333";
const outputId="44444444-4444-4444-8444-444444444444";
const sourceHash="a".repeat(64),outputHash="b".repeat(64);
const asset=(id,sha256,{width=1920,height=1080,fps="30/1",transfer="bt709",duration="8.0"}={})=>({
 id,ownerId,projectId,sha256,mediaType:"video/mp4",status:"ready",
 metadata:{probe:{format:{duration},streams:[{codec_type:"video",width,height,avg_frame_rate:fps,color_transfer:transfer}]}}
});
const step=(kind,config)=>({id:kind,kind,provider:"runway",config});
const lineage={sourceAssetId:sourceId,sourceSha256:sourceHash,outputAssetId:outputId,outputSha256:outputHash};
const validate=(kind,config,output)=>validateVideoFinishingDerivative({
 contract:createVideoFinishingOutputAcceptanceContract({step:step(kind,config),sourceEvidence:{durationSeconds:8,width:1920,height:1080,frameRate:30,dynamicRange:"sdr"}}),
 inputAsset:asset(sourceId,sourceHash),outputAsset:asset(outputId,outputHash,output),lineage
});

test("upscale accepts a distinct, scoped, checksummed 4K derivative with preserved timing and range",()=>{
 const result=validate("upscale",{resolution:"4k",model:"magnific_video_upscaler_creative"},{width:4096,height:2304});
 assert.equal(result.accepted,true);
 assert.equal(result.nextStageAllowed,true);
});

test("frame-rate stage requires the exact planned output rate",()=>{
 assert.equal(validate("frame_rate",{targetFrameRate:60,model:"enhance_frame_rate"},{fps:"60/1"}).accepted,true);
 const rejected=validate("frame_rate",{targetFrameRate:60,model:"enhance_frame_rate"},{fps:"50/1"});
 assert.equal(rejected.accepted,false);
 assert.ok(rejected.failures.some(item=>item.code==="target_frame_rate_mismatch"));
});

test("fractional frame-rate aliases match their rational FFprobe representation",()=>{
 assert.equal(validate("frame_rate",{targetFrameRate:"59_94",model:"enhance_frame_rate"},{fps:"60000/1001"}).accepted,true);
});

test("HDR stage requires an HDR transfer characteristic and preserves geometry",()=>{
 assert.equal(validate("hdr",{model:"ruby"},{transfer:"smpte2084"}).accepted,true);
 const rejected=validate("hdr",{model:"ruby"},{transfer:"bt709"}); 
 assert.ok(rejected.failures.some(item=>item.code==="hdr_output_missing"));
});

test("rejects cross-project output and mismatched lineage",()=>{
 const contract=createVideoFinishingOutputAcceptanceContract({step:step("upscale",{resolution:"4k"}),sourceEvidence:{durationSeconds:8,width:1920,height:1080,frameRate:30,dynamicRange:"sdr"}});
 const output=asset(outputId,outputHash,{width:4096,height:2304});
 output.projectId="99999999-9999-4999-8999-999999999999";
 const result=validateVideoFinishingDerivative({contract,inputAsset:asset(sourceId,sourceHash),outputAsset:output,lineage});
 assert.equal(result.accepted,false);
 assert.ok(result.failures.some(item=>item.code==="tenant_scope_mismatch"));
});

test("rejects source overwrite, changed duration and missing checksum lineage",()=>{
 const contract=createVideoFinishingOutputAcceptanceContract({step:step("upscale",{resolution:"4k"}),sourceEvidence:{durationSeconds:8,width:1920,height:1080,frameRate:30,dynamicRange:"sdr"}});
 const same=asset(sourceId,sourceHash,{width:4096,height:2304});
 const result=validateVideoFinishingDerivative({contract,inputAsset:asset(sourceId,sourceHash),outputAsset:same,lineage});
 assert.ok(result.failures.some(item=>item.code==="asset_identity_reused"));
 const long=validate("upscale",{resolution:"4k"},{width:4096,height:2304,duration:"9.0"});
 assert.ok(long.failures.some(item=>item.code==="duration_changed"));
 const badLineage=validateVideoFinishingDerivative({contract,inputAsset:asset(sourceId,sourceHash),outputAsset:asset(outputId,outputHash,{width:4096,height:2304}),lineage:{...lineage,outputSha256:"c".repeat(64)}});
 assert.ok(badLineage.failures.some(item=>item.code==="lineage_receipt_mismatch"));
});

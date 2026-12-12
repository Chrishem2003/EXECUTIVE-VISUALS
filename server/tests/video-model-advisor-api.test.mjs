import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const port=await new Promise(resolve=>{
 const probe=createServer();probe.listen(0,"127.0.0.1",()=>{const value=probe.address().port;probe.close(()=>resolve(value));});
});
const dataDir=await mkdtemp(join(tmpdir(),"ev-video-model-advisor-api-"));
const webDir=join(dataDir,"web");
await mkdir(webDir,{recursive:true});
await writeFile(join(webDir,"index.html"),"<!doctype html><html><body>test</body></html>");
const pricing=[{
 provider:"runway",model:"seedance2_5",currency:"USD",
 sourceUrl:"https://pricing.example.test/runway",
 observedAt:"2026-12-11T00:00:00.000Z",expiresAt:"2027-01-11T00:00:00.000Z",
 ratesPerSecond:{"720p":0.12},billingIncrementSeconds:1
}];
const child=spawn(process.execPath,["server/index.mjs"],{
 cwd:process.cwd(),
 env:{
  ...process.env,NODE_ENV:"development",AUTH_MODE:"local",AUTH_RATE_LIMIT:"1000",
  API_HOST:"127.0.0.1",API_PORT:String(port),DATA_DIR:dataDir,
  MEDIA_ROOT:join(dataDir,"media"),WEB_ROOT:webDir,DISABLE_WORKER:"true",
  VIDEO_GATEWAY_PROVIDER:"runway",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  CLOUD_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",RUNWAY_VIDEO_ALLOW_REMOTE:"true",
  RUNWAYML_API_SECRET:"test-runway-secret",RUNWAY_VIDEO_MODEL:"seedance2_5",
  VIDEO_MODEL_PRICING_JSON:JSON.stringify(pricing)
 },
 stdio:["ignore","pipe","pipe"]
});
let stderr="";
child.stderr.on("data",chunk=>stderr+=chunk.toString());
const base="http://127.0.0.1:"+port;
async function waitForApi(){
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw new Error("API exited early: "+stderr);
  try{const response=await fetch(base+"/api/health");if(response.ok)return;}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 throw new Error("API did not start: "+stderr);
}
async function register(){
 const response=await fetch(base+"/api/auth/register",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({email:"advisor-test@example.test",password:"local-test-password-123"})
 });
 assert.equal(response.status,201,await response.text());
 return response.headers.get("set-cookie").split(";")[0];
}
test("authenticated video model advisor returns priced options without provider work and rejects missing rights",async t=>{
 t.after(async()=>{
  if(child.exitCode===null){
   child.kill("SIGTERM");
   await new Promise(resolve=>child.once("exit",resolve));
  }
  await rm(dataDir,{recursive:true,force:true});
 });
 await waitForApi();
 const cookie=await register();
 const response=await fetch(base+"/api/video-model-advisor",{
  method:"POST",headers:{"content-type":"application/json",cookie},
  body:JSON.stringify({
   request:{prompt:"A premium product reveal.",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",audioMode:"none",referenceImageCount:0,rightsConfirmed:true}
  })
 });
 if(response.status!==200)throw new Error("Advisor endpoint returned "+response.status+": "+await response.text());
 const result=await response.json();
 assert.equal(result.status,"recommendations_available");
 assert.equal(result.recommendations.USD.provider,"runway");
 assert.equal(result.recommendations.USD.model,"seedance2_5");
 assert.equal(result.recommendations.USD.estimatedCost.amount,0.96);
 assert.equal(result.requestsSubmitted,false);
 assert.equal(result.providerCallsMade,0);
 const editPlanResponse=await fetch(base+"/api/video-edit-route-advisor",{
  method:"POST",headers:{"content-type":"application/json",cookie},
  body:JSON.stringify({sourceDurationSeconds:8,resolution:"720p",operation:"localized-edit",maxEstimatedUsd:10})
 });
 if(editPlanResponse.status!==200)throw new Error("Edit route advisor endpoint returned "+editPlanResponse.status+": "+await editPlanResponse.text());
 const editPlan=await editPlanResponse.json();
 assert.equal(editPlan.planningOnly,true);
 assert.ok(editPlan.routes.some(route=>route.model==="seedance2_5"));
 assert.ok(editPlan.routes.some(route=>route.model==="aleph2"));
 assert.equal(editPlan.summary.providerRequestsSubmitted,false);
 assert.equal(editPlan.summary.creditsReserved,false);
 assert.equal(editPlan.summary.executionAllowed,false);
 const sessionResponse=await fetch(base+"/api/video-edit-session-plan",{
  method:"POST",headers:{"content-type":"application/json",cookie},
  body:JSON.stringify({
   sourceDurationSeconds:60,resolution:"720p",maxEstimatedUsd:20,
   edits:[
    {id:"edit-1",shotId:"shot-1",tool:"prompt-edit",startSeconds:0,endSeconds:8,prompt:"Change the jacket to red. Preserve the person and background."},
    {id:"edit-2",shotId:"shot-1",tool:"relight",startSeconds:0,endSeconds:8,afterEditId:"edit-1",prompt:"Warm the key light; preserve all other details."}
   ]
  })
 });
 if(sessionResponse.status!==200)throw new Error("Edit session endpoint returned "+sessionResponse.status+": "+await sessionResponse.text());
 const session=await sessionResponse.json();
 assert.equal(session.planningOnly,true);
 assert.equal(session.summary.editCount,2);
 assert.equal(session.summary.shotCount,1);
 assert.equal(session.edits[1].afterEditId,"edit-1");
 assert.equal(session.summary.providerRequestsSubmitted,false);
 assert.equal(session.summary.creditsReserved,false);
 assert.equal(session.summary.executionAllowed,false);
 const invalid=await fetch(base+"/api/video-model-advisor",{
  method:"POST",headers:{"content-type":"application/json",cookie},
  body:JSON.stringify({request:{prompt:"A shot.",durationSeconds:8,aspectRatio:"16:9",resolution:"720p",rightsConfirmed:false}})
 });
 assert.equal(invalid.status,400);
 const invalidBody=await invalid.json();
 assert.equal(invalidBody.error.code,"VIDEO_MODEL_ADVISOR_INPUT_INVALID");
 const finishingResponse=await fetch(base+"/api/video-finishing-plan",{
  method:"POST",headers:{"content-type":"application/json",cookie},
  body:JSON.stringify({
   sourceDurationSeconds:8,sourceWidth:1920,sourceHeight:1080,sourceFrameRate:30,sourceDynamicRange:"sdr",
   steps:["upscale","frame_rate","hdr"],resolution:"4k",targetFrameRate:60,maxEstimatedUsd:10,pricingDate:"2026-12-03"
  })
 });
 if(finishingResponse.status!==200)throw new Error("Finishing planner endpoint returned "+finishingResponse.status+": "+await finishingResponse.text());
 const finishing=await finishingResponse.json();
 assert.equal(finishing.planningOnly,true);
 assert.equal(finishing.steps.length,3);
 assert.equal(finishing.totalEstimatedUsd,6.12);
 assert.equal(finishing.summary.providerRequestsSubmitted,false);
 assert.equal(finishing.summary.creditsReserved,false);
 assert.equal(finishing.summary.executionAllowed,false);
 const invalidFinishing=await fetch(base+"/api/video-finishing-plan",{
  method:"POST",headers:{"content-type":"application/json",cookie},
  body:JSON.stringify({sourceDurationSeconds:8,sourceWidth:1920,sourceHeight:1080,sourceFrameRate:30,sourceDynamicRange:"hdr",steps:["hdr"],pricingDate:"2026-12-03"})
 });
 assert.equal(invalidFinishing.status,400);
 const invalidFinishingBody=await invalidFinishing.json();
 assert.equal(invalidFinishingBody.error.code,"VIDEO_FINISHING_PLAN_INVALID");
});

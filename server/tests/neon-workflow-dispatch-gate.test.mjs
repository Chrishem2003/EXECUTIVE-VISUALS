import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,mkdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

async function freePort(){
 return await new Promise(resolve=>{
  const server=createServer();
  server.listen(0,"127.0.0.1",()=>{const port=server.address().port;server.close(()=>resolve(port));});
 });
}

test("Neon dispatch gate rejects SQLite workflow definitions before creating a local run",async()=>{
 const port=await freePort();
 const dataDir=await mkdtemp(join(tmpdir(),"ev-neon-workflow-gate-"));
 const webDir=join(dataDir,"web");
 await mkdir(webDir,{recursive:true});
 await writeFile(join(webDir,"index.html"),"<!doctype html><html><body>test</body></html>");
 const child=spawn(process.execPath,["server/index.mjs"],{
  cwd:process.cwd(),
  env:{
   ...process.env,NODE_ENV:"development",AUTH_MODE:"local",AUTH_RATE_LIMIT:"1000",
   NEON_STAGING_RUNTIME_ENABLED:"false",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",
   DISABLE_WORKER:"true",API_HOST:"127.0.0.1",API_PORT:String(port),DATA_DIR:dataDir,
   MEDIA_ROOT:join(dataDir,"media"),WEB_ROOT:webDir,SUPABASE_URL:"",SUPABASE_SERVICE_ROLE_KEY:""
  },
  stdio:["ignore","ignore","ignore"]
 });
 const base="http://127.0.0.1:"+port;
 try{
  let ready=false;
  for(let attempt=0;attempt<100;attempt++){
   if(child.exitCode!==null)throw new Error("API exited before readiness.");
   try{const response=await fetch(base+"/api/health");if(response.ok){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(ready,true,"API should become ready");
  const registration=await fetch(base+"/api/auth/register",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({email:"neon-gate@example.test",password:"local-test-password-123"})
  });
  assert.equal(registration.status,201,await registration.clone().text());
  const cookie=registration.headers.get("set-cookie").split(";")[0];
  const graph={
   id:"gate-graph",projectId:null,revision:1,
   nodes:[{id:"brief",kind:"text",label:"Brief",inputs:[],outputs:[{id:"text",type:"text"}],config:{}}],
   edges:[]
  };
  const created=await fetch(base+"/api/workflows",{
   method:"POST",headers:{"content-type":"application/json",cookie},
   body:JSON.stringify({name:"Neon gate workflow",graph})
  });
  assert.equal(created.status,201,await created.clone().text());
  const workflow=(await created.json()).workflow;
  const run=await fetch(base+"/api/workflows/"+workflow.id+"/run",{
   method:"POST",headers:{cookie}
  });
  assert.equal(run.status,503,await run.clone().text());
  assert.equal((await run.json()).error.code,"DURABLE_WORKFLOW_DEFINITIONS_REQUIRED");
 }finally{
  child.kill("SIGTERM");
  await new Promise(resolve=>{
   if(child.exitCode!==null)return resolve();
   child.once("exit",resolve);
   setTimeout(()=>{child.kill("SIGKILL");resolve();},3000).unref();
  });
  await rm(dataDir,{recursive:true,force:true});
 }
});

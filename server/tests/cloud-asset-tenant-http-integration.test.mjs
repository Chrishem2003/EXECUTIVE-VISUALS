import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,mkdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";

const origin="https://executive-visuals-1.onrender.com";
const worker="https://executive-visuals-d1-staging.chrishem.workers.dev";
const owner={email:"tenant-owner@example.test",password:"Owner-test-password-2026!"};
const editor={email:"tenant-editor@example.test",password:"Editor-test-password-2026!"};
const viewer={email:"tenant-viewer@example.test",password:"Viewer-test-password-2026!"};
const outsider={email:"tenant-outsider@example.test",password:"Outsider-test-password-2026!"};
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);

async function unusedPort(){
 return new Promise((resolve,reject)=>{
  const probe=createServer();probe.once("error",reject);
  probe.listen(0,"127.0.0.1",()=>{const port=probe.address().port;probe.close(error=>error?reject(error):resolve(port));});
 });
}

test("real HTTP routes enforce owner/editor/viewer/outsider boundaries for shared project assets",async t=>{
 const port=await unusedPort(),root=await mkdtemp(join(tmpdir(),"ev-tenant-http-"));
 const web=join(root,"web"),data=join(root,"data");await mkdir(web,{recursive:true});await mkdir(data,{recursive:true});
 await writeFile(join(web,"index.html"),"<!doctype html><html><body>tenant test</body></html>");
 const allowlist=[owner.email,editor.email,viewer.email,outsider.email].join(",");
 const child=spawn(process.execPath,["server/index.mjs"],{cwd:process.cwd(),env:{
  ...process.env,NODE_ENV:"production",AUTH_MODE:"local",STAGING_LOCAL_AUTH_ENABLED:"true",
  STAGING_LOCAL_AUTH_ORIGIN:origin,STAGING_LOCAL_AUTH_ALLOWLIST:allowlist,D1_STAGING_WORKER_URL:worker,
  PUBLIC_APP_URL:origin+"/",CORS_ORIGINS:origin,API_HOST:"127.0.0.1",API_PORT:String(port),
  DATA_DIR:data,DB_FILE:join(data,"tenant.sqlite"),MEDIA_ROOT:join(data,"media"),WEB_ROOT:web,
  DATA_DIR_PERSISTENCE:"persistent-volume",REQUIRE_PERSISTENT_DATA_DIR:"true",DISABLE_WORKER:"true",AUTH_RATE_LIMIT:"1000"
 },stdio:["ignore","pipe","pipe"]});
 let stdout="",stderr="";child.stdout.on("data",x=>stdout+=x);child.stderr.on("data",x=>stderr+=x);
 const base="http://127.0.0.1:"+port;
 const stop=async()=>{
  if(child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");
  await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)return resolve();const timer=setTimeout(resolve,2500);child.once("exit",()=>{clearTimeout(timer);resolve();});});
  await rm(root,{recursive:true,force:true});
 };
 t.after(stop);
 async function wait(){
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw new Error("API exited: "+stderr);try{const r=await fetch(base+"/api/health");if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}
  throw new Error("API did not start. stdout="+stdout+" stderr="+stderr);
 }
 async function call(path,{method="GET",body,headers={},cookie}={}){
  const h=new Headers(headers);h.set("origin",origin);h.set("sec-fetch-site","same-origin");
  if(body!==undefined&&!(body instanceof Buffer))h.set("content-type","application/json");
  if(cookie)h.set("cookie",cookie);
  return fetch(base+path,{method,headers:h,body:body===undefined?undefined:body instanceof Buffer?body:JSON.stringify(body)});
 }
 async function register(user){
  const r=await call("/api/auth/register",{method:"POST",body:user});
  assert.equal(r.status,201,await r.clone().text());
  const setCookie=r.headers.get("set-cookie")||"";
  const cookie=setCookie.split(";")[0];assert.ok(cookie.includes("="),"registration must issue a named session cookie");
  return cookie;
 }
 await wait();
 const ownerCookie=await register(owner),editorCookie=await register(editor),viewerCookie=await register(viewer),outsiderCookie=await register(outsider);
 const viewerIdentityResponse=await call("/api/me",{cookie:viewerCookie});
 assert.equal(viewerIdentityResponse.status,200);
 const viewerId=(await viewerIdentityResponse.json()).user.id;

 const created=await call("/api/projects",{method:"POST",cookie:ownerCookie,body:{name:"Tenant isolation acceptance project"}});
 assert.equal(created.status,201,await created.clone().text());
 const projectId=(await created.json()).project.id;
 assert.match(projectId,/^[0-9a-f-]{36}$/i);

 const addEditor=await call("/api/projects/"+projectId+"/members",{method:"POST",cookie:ownerCookie,body:{email:editor.email,role:"editor"}});
 assert.equal(addEditor.status,201,await addEditor.clone().text());
 const addViewer=await call("/api/projects/"+projectId+"/members",{method:"POST",cookie:ownerCookie,body:{email:viewer.email,role:"viewer"}});
 assert.equal(addViewer.status,201,await addViewer.clone().text());

 const viewerProject=await call("/api/projects/"+projectId,{cookie:viewerCookie});
 assert.equal(viewerProject.status,200);assert.equal((await viewerProject.json()).project.accessRole,"viewer");
 const outsiderProject=await call("/api/projects/"+projectId,{cookie:outsiderCookie});
 assert.equal(outsiderProject.status,404);

 const upload=await call("/api/assets",{method:"POST",cookie:ownerCookie,headers:{"x-project-id":projectId,"content-type":"image/png","x-file-name":"owner-private.png"},body:png});
 assert.equal(upload.status,201,await upload.clone().text());
 const asset=(await upload.json()).asset;assert.equal(asset.projectId,projectId);
 assert.equal(asset.sha256,createHash("sha256").update(png).digest("hex"));

 const viewerList=await call("/api/assets?projectId="+projectId,{cookie:viewerCookie});
 assert.equal(viewerList.status,200);
 const viewerAssets=(await viewerList.json()).assets;
 assert.equal(viewerAssets.length,1);assert.equal(viewerAssets[0].id,asset.id);
 const viewerDownload=await call("/api/assets/"+asset.id+"/file",{cookie:viewerCookie});
 assert.equal(viewerDownload.status,200);
 assert.deepEqual(Buffer.from(await viewerDownload.arrayBuffer()),png);

 const viewerUpload=await call("/api/assets",{method:"POST",cookie:viewerCookie,headers:{"x-project-id":projectId,"content-type":"image/png","x-file-name":"forbidden.png"},body:png});
 assert.equal(viewerUpload.status,404);
 const viewerDelete=await call("/api/assets/"+asset.id,{method:"DELETE",cookie:viewerCookie});
 assert.equal(viewerDelete.status,404);

 const outsiderList=await call("/api/assets?projectId="+projectId,{cookie:outsiderCookie});
 assert.equal(outsiderList.status,200);assert.deepEqual((await outsiderList.json()).assets,[]);
 const outsiderDownload=await call("/api/assets/"+asset.id+"/file",{cookie:outsiderCookie});
 assert.equal(outsiderDownload.status,404);

 const editorUpload=await call("/api/assets",{method:"POST",cookie:editorCookie,headers:{"x-project-id":projectId,"content-type":"image/png","x-file-name":"editor-upload.png"},body:png});
 assert.equal(editorUpload.status,201,await editorUpload.clone().text());

 const viewerCannotManage=await call("/api/projects/"+projectId+"/members/"+viewerId,{method:"DELETE",cookie:viewerCookie});
 assert.equal(viewerCannotManage.status,403);

 const promote=await call("/api/projects/"+projectId+"/members",{method:"POST",cookie:ownerCookie,body:{email:viewer.email,role:"editor"}});
 assert.equal(promote.status,201,await promote.clone().text());
 const promotedViewerUpload=await call("/api/assets",{method:"POST",cookie:viewerCookie,headers:{"x-project-id":projectId,"content-type":"image/png","x-file-name":"editor-upload.png"},body:png});
 assert.equal(promotedViewerUpload.status,201,await promotedViewerUpload.clone().text());

 const ownerList=await call("/api/assets?projectId="+projectId,{cookie:ownerCookie});
 assert.equal(ownerList.status,200);assert.equal((await ownerList.json()).assets.length,3);
});

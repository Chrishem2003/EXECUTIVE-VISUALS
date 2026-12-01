import {createHash,randomBytes,randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
import {createNeonObjectStorage} from "../server/neon-object-storage.mjs";

const MAX_BYTES=8*1024*1024;

export async function runNeonObjectStorageAcceptance({storage,fetchImpl=globalThis.fetch,timeoutMs=15000}={}){
 if(!storage||typeof storage.checkReadiness!=="function"||typeof storage.upload!=="function"||
    typeof storage.verifyObject!=="function"||typeof storage.createSignedUrl!=="function"||typeof storage.remove!=="function")
  throw new Error("Neon storage acceptance requires the complete private object-storage adapter.");
 if(typeof fetchImpl!=="function")throw new Error("Neon storage acceptance requires fetch.");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000)throw new Error("Neon storage acceptance timeout is invalid.");
 const ownerId=randomUUID(),projectId=randomUUID(),attemptId=randomUUID();
 const objectPath=ownerId+"/"+projectId+"/attempt-"+attemptId+".txt";
 const payload=Buffer.from("Executive Visuals private Neon storage acceptance\n"+randomBytes(32).toString("hex")+"\n","utf8");
 if(payload.length>MAX_BYTES)throw new Error("Neon storage acceptance fixture exceeds the test byte limit.");
 const sha256=createHash("sha256").update(payload).digest("hex");
 let uploaded=false;
 try{
  const readiness=await storage.checkReadiness();
  if(readiness?.ready!==true||readiness?.storage!=="private")throw new Error("Neon Object Storage bucket is not ready and private.");
  await storage.upload(objectPath,payload,"text/plain");uploaded=true;
  const verified=await storage.verifyObject(objectPath,{expectedSize:payload.length,expectedSha256:sha256,contentType:"text/plain"});
  if(verified?.size!==payload.length||verified?.sha256!==sha256||verified?.contentType!=="text/plain")
   throw Object.assign(new Error("Neon storage read-back did not match the uploaded bytes."),{code:"NEON_STORAGE_ACCEPTANCE_INTEGRITY_FAILED"});
  const signedUrl=await storage.createSignedUrl(objectPath,300);
  let signed;
  try{signed=new URL(signedUrl);if(signed.protocol!=="https:"||signed.username||signed.password||signed.hash)throw new Error();}
  catch{throw new Error("Neon storage returned an unsafe signed read URL.");}
  const signal=AbortSignal.timeout(timeoutMs);
  const unsignedUrl=new URL("/"+encodeURIComponent(storage.bucket)+"/"+objectPath.split("/").map(encodeURIComponent).join("/"),storage.endpoint).href;
  const publicResponse=await fetchImpl(unsignedUrl,{method:"GET",redirect:"error",signal});
  if(publicResponse.ok)throw Object.assign(new Error("Neon storage object is readable without a signed URL."),{code:"NEON_STORAGE_PUBLIC_READ_EXPOSED"});
  if(![401,403,404].includes(publicResponse.status))throw Object.assign(new Error("Neon unsigned object request did not fail closed (HTTP "+publicResponse.status+")."),{code:"NEON_STORAGE_PUBLIC_READ_UNVERIFIED"});
  const signedResponse=await fetchImpl(signed.href,{method:"GET",redirect:"error",signal});
  if(!signedResponse.ok)throw Object.assign(new Error("Neon signed URL read-back failed (HTTP "+signedResponse.status+")."),{code:"NEON_STORAGE_SIGNED_READ_FAILED"});
  const actualType=signedResponse.headers?.get?.("content-type")?.split(";")[0]?.trim().toLowerCase();
  const actualBytes=Buffer.from(await signedResponse.arrayBuffer());
  const actualSha=createHash("sha256").update(actualBytes).digest("hex");
  if(actualType!=="text/plain"||actualBytes.length!==payload.length||actualSha!==sha256)
   throw Object.assign(new Error("Neon signed URL returned altered bytes or metadata."),{code:"NEON_STORAGE_ACCEPTANCE_INTEGRITY_FAILED"});
  await storage.remove(objectPath);
  const removedResponse=await fetchImpl(signed.href,{method:"GET",redirect:"error",signal});
  if(removedResponse.ok)throw Object.assign(new Error("Neon storage object remained readable after deletion."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
  if(![403,404].includes(removedResponse.status))throw Object.assign(new Error("Neon storage deletion verification returned HTTP "+removedResponse.status+"."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
  uploaded=false;
  return Object.freeze({provider:"neon-object-storage",bucket:storage.bucket,privateReadConfirmed:true,
   signedReadVerified:true,sha256,size:payload.length,deleteVerified:true});
 }finally{
  if(uploaded)await storage.remove(objectPath).catch(()=>{});
 }
}

async function main(){
 if(process.env.NEON_STORAGE_INTEGRATION_ENABLED!=="true"){
  console.error("NEON_STORAGE_INTEGRATION_SKIPPED: set NEON_STORAGE_INTEGRATION_ENABLED=true to run the live private-bucket acceptance test.");
  process.exitCode=2;return;
 }
 const storage=createNeonObjectStorage();
 const result=await runNeonObjectStorageAcceptance({storage});
 console.log("NEON_STORAGE_ACCEPTANCE_OK "+JSON.stringify(result));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(error=>{
  console.error("NEON_STORAGE_ACCEPTANCE_FAILED "+String(error?.code||"INTEGRATION_FAILED"));
  process.exitCode=1;
 });
}

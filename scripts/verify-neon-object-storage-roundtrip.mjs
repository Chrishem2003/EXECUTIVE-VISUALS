import {createHash,randomBytes,randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
import {createNeonObjectStorage} from "../server/neon-object-storage.mjs";

const MAX_BYTES=8*1024*1024;

export const APPROVED_NEON_STORAGE_TARGET = Object.freeze({
 projectId:"hidden-boat-85273783",
 branchId:"br-rapid-cherry-bemy096c",
 region:"us-east-2",
 bucket:"executive-visuals-media"
});

export function validateNeonStorageTarget(env=process.env){
 if(env.NEON_STORAGE_INTEGRATION_ENABLED!=="true"||
    env.NEON_STORAGE_CONFIRMATION!=="RUN_ISOLATED_STAGING_STORAGE_ACCEPTANCE")
  throw new Error("Live Neon storage acceptance requires explicit isolated-staging confirmation.");
 const target=APPROVED_NEON_STORAGE_TARGET;
 if(env.NEON_STORAGE_PROJECT_ID!==target.projectId||
    env.NEON_STORAGE_BRANCH_ID!==target.branchId||
    env.NEON_STORAGE_REGION!==target.region||
    env.NEON_STORAGE_BUCKET!==target.bucket)
  throw new Error("Neon storage acceptance target does not match the exact approved isolated staging project, branch, region and private bucket.");
 let endpoint;
 try{endpoint=new URL(String(env.NEON_STORAGE_ENDPOINT||""));}catch{
  throw new Error("Neon storage endpoint is missing or invalid.");
 }
 const host=endpoint.hostname.toLowerCase();
 const expectedHost=new RegExp("^"+target.branchId+"\\.storage\\.c-[a-z0-9-]+\\."+target.region+"\\.aws\\.neon\\.tech$");
 if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||
    endpoint.pathname!=="/"||endpoint.search||endpoint.hash||!expectedHost.test(host))
  throw new Error("Neon storage endpoint is not the exact isolated staging branch endpoint.");
 const accessKey=String(env.NEON_STORAGE_ACCESS_KEY_ID||"");
 const secret=String(env.NEON_STORAGE_SECRET_ACCESS_KEY||"");
 if(!/^nak_live_[A-Za-z0-9_-]{8,}$/.test(accessKey)||
    !/^nsk_live_[A-Za-z0-9_-]{8,}$/.test(secret))
  throw new Error("Neon storage credentials are missing or do not use the expected scoped credential format.");
 return Object.freeze({
  projectId:target.projectId,
  branchId:target.branchId,
  region:target.region,
  bucket:target.bucket,
  endpointHost:host
 });
}

export async function runNeonObjectStorageAcceptance({storage,fetchImpl=globalThis.fetch,timeoutMs=15000}={}){
 if(!storage||typeof storage.checkReadiness!=="function"||typeof storage.upload!=="function"||
    typeof storage.verifyObject!=="function"||typeof storage.createSignedUrl!=="function"||typeof storage.remove!=="function")
  throw new Error("Neon storage acceptance requires the complete private object-storage adapter.");
 if(typeof fetchImpl!=="function")throw new Error("Neon storage acceptance requires fetch.");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000)throw new Error("Neon storage acceptance timeout is invalid.");
 const ownerId=randomUUID(),projectId=randomUUID(),attemptId=randomUUID();
 const objectPath=ownerId+"/"+projectId+"/attempt-"+attemptId+".txt";
 const payload=Buffer.from("Executive Visuals private Neon storage acceptance\\n"+randomBytes(32).toString("hex")+"\\n","utf8");
 if(payload.length>MAX_BYTES)throw new Error("Neon storage acceptance fixture exceeds the test byte limit.");
 const sha256=createHash("sha256").update(payload).digest("hex");
 let uploadAttempted=false,deleteVerified=false,primaryError=null,cleanupError=null;
 try{
  const readiness=await storage.checkReadiness();
  if(readiness?.ready!==true||readiness?.storage!=="private")throw new Error("Neon Object Storage bucket is not ready and private.");
  // Mark before the request: a timeout can happen after the object was committed remotely.
  uploadAttempted=true;
  await storage.upload(objectPath,payload,"text/plain");
  const verified=await storage.verifyObject(objectPath,{expectedSize:payload.length,expectedSha256:sha256,contentType:"text/plain"});
  if(verified?.size!==payload.length||verified?.sha256!==sha256||verified?.contentType!=="text/plain")
   throw Object.assign(new Error("Neon storage read-back did not match the uploaded bytes."),{code:"NEON_STORAGE_ACCEPTANCE_INTEGRITY_FAILED"});
  const signedUrl=await storage.createSignedUrl(objectPath,300);
  let signed;
  try{
   signed=new URL(signedUrl);
   const endpoint=new URL(storage.endpoint);
   const expectedPath="/"+encodeURIComponent(storage.bucket)+"/"+objectPath.split("/").map(encodeURIComponent).join("/");
   const params=signed.searchParams;
   const credential=params.get("X-Amz-Credential")||"";
   const signature=params.get("X-Amz-Signature")||"";
   const credentialParts=credential.split("/");
   if(endpoint.protocol!=="https:"||signed.protocol!=="https:"||signed.origin!==endpoint.origin||
      signed.pathname!==expectedPath||signed.username||signed.password||signed.hash||
      params.get("X-Amz-Algorithm")!=="AWS4-HMAC-SHA256"||
      params.get("X-Amz-Expires")!=="300"||params.get("X-Amz-SignedHeaders")!=="host"||
      credentialParts.length!==5||!/^\d{8}$/.test(credentialParts[1])||
      !/^[a-z0-9]+(?:-[a-z0-9]+){2,3}$/.test(credentialParts[2])||
      credentialParts[3]!=="s3"||credentialParts[4]!=="aws4_request"||
      !/^\d{8}T\d{6}Z$/.test(params.get("X-Amz-Date")||"")||
      !/^[a-f0-9]{64}$/i.test(signature))
    throw new Error();
  }catch{throw Object.assign(new Error("Neon storage returned a signed URL outside the configured private endpoint, bucket, object or bounded expiry."),{code:"NEON_STORAGE_SIGNED_URL_UNSAFE"});}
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
  const removed=await storage.remove(objectPath);
  if(removed!==true)throw Object.assign(new Error("Neon storage did not confirm cleanup of the acceptance object."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
  const removedResponse=await fetchImpl(signed.href,{method:"GET",redirect:"error",signal});
  if(removedResponse.ok)throw Object.assign(new Error("Neon storage object remained readable after deletion."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
  if(![403,404].includes(removedResponse.status))throw Object.assign(new Error("Neon storage deletion verification returned HTTP "+removedResponse.status+"."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
  deleteVerified=true;
 }catch(error){primaryError=error;}
 if(uploadAttempted&&!deleteVerified){
  try{
   const removed=await storage.remove(objectPath);
   if(removed!==true)throw Object.assign(new Error("Neon storage did not confirm cleanup of the acceptance object."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
  }catch(error){cleanupError=error;}
 }
 if(primaryError&&cleanupError)throw new AggregateError([primaryError,cleanupError],"Neon storage acceptance failed and cleanup also failed.");
 if(primaryError)throw primaryError;
 if(cleanupError)throw cleanupError;
 return Object.freeze({provider:"neon-object-storage",bucket:storage.bucket,privateReadConfirmed:true,
  signedReadVerified:true,sha256,size:payload.length,deleteVerified:true});
}

async function main(){
 if(process.env.NEON_STORAGE_INTEGRATION_ENABLED!=="true"){
  console.error("NEON_STORAGE_INTEGRATION_SKIPPED: set NEON_STORAGE_INTEGRATION_ENABLED=true to run the live private-bucket acceptance test.");
  process.exitCode=2;return;
 }
 validateNeonStorageTarget(process.env);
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

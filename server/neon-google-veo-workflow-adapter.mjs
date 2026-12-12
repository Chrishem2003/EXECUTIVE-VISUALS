import {createGoogleCloudWorkloadIdentity} from "./google-cloud-workload-identity.mjs";
import {createGoogleVeoCloudVideoAdapter} from "./google-veo-cloud-video-adapter.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});

export function createNeonGoogleVeoWorkflowAdapter({
 env=process.env,fetchImpl=globalThis.fetch,resolveActualCost,ingestOutputs,resolveReferenceImageDataUrl=null,
 outputHosts=String(env.GOOGLE_VEO_OUTPUT_HOSTS||"storage.googleapis.com").split(",").map(value=>value.trim()).filter(Boolean),
 timeoutMs=30000,identity=null
}={}){
 const projectId=String(env.GOOGLE_CLOUD_PROJECT_ID||"").trim();
 const location=String(env.GOOGLE_CLOUD_LOCATION||"us-central1").trim();
 const model=String(env.GOOGLE_VEO_MODEL||"veo-3.1-generate-001").trim();
 const outputStorageUri=String(env.GOOGLE_VEO_OUTPUT_GCS_URI||"").trim();
 if(!projectId||!outputStorageUri)throw fail("Veo workflow composition requires an explicit Google Cloud project and private GCS output prefix.","GOOGLE_VEO_CONFIGURATION_INVALID");
 if(typeof resolveActualCost!=="function"||typeof ingestOutputs!=="function")throw fail("Veo workflow composition requires the authoritative USD cost resolver and private output ingestor.","GOOGLE_VEO_GOVERNANCE_REQUIRED");
 const workloadIdentity=identity||createGoogleCloudWorkloadIdentity({
  fetchImpl,outputStorageUri,serviceAccountEmail:env.GOOGLE_CLOUD_SERVICE_ACCOUNT_EMAIL||"",
  expectedProjectId:projectId,expectedLocation:location,expectedModel:model,
  timeoutMs:Math.min(timeoutMs,30000)
 });
 if(!workloadIdentity||typeof workloadIdentity.getAccessToken!=="function"||typeof workloadIdentity.resolveGcsOutputUrl!=="function")
  throw fail("Veo workload identity must expose metadata-backed access tokens and prefix-scoped GCS URL signing.","GOOGLE_VEO_GOVERNANCE_REQUIRED");
 const adapter=createGoogleVeoCloudVideoAdapter({
  projectId,location,model,outputStorageUri,
  enabled:env.GOOGLE_VEO_VIDEO_ENABLED==="true",allowRemote:env.GOOGLE_VEO_VIDEO_ALLOW_REMOTE==="true",
  getAccessToken:workloadIdentity.getAccessToken,resolveGcsOutputUrl:workloadIdentity.resolveGcsOutputUrl,
  resolveActualCost,ingestOutputs,resolveReferenceImageDataUrl,fetchImpl,outputHosts,timeoutMs
 });
 return Object.freeze({provider:"google-veo",model,adapter,workloadIdentity,identityMode:workloadIdentity.identityMode||"injected-workload-identity"});
}

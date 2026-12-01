import {resolveNeonStagingIdentity} from "./neon-staging-identity.mjs";
const ALLOWED_BRANCH_NAMES=new Set(["staging","executive-visuals-staging"]);
const RESOURCE_ID=/^[a-z0-9-]{1,60}$/;

function add(blockers,code){if(!blockers.includes(code))blockers.push(code);}
function nonempty(value){return typeof value==="string"&&value.trim().length>0;}

export function evaluateRenderNeonWorkerReadiness({env=process.env,render={}}={}){
 const blockers=[],warnings=[];
 const serviceType=String(render.serviceType||"").trim().toLowerCase();
 const plan=String(render.plan||"").trim().toLowerCase();
 const environment=String(render.environment||"").trim().toLowerCase();
 const branch=String(render.branch||"").trim();
 const autoDeploy=render.autoDeploy===true||render.autoDeploy==="true";
 if(serviceType!=="background_worker")add(blockers,"RENDER_SERVICE_TYPE_MUST_BE_BACKGROUND_WORKER");
 if(environment!=="staging")add(blockers,"RENDER_ENVIRONMENT_MUST_BE_STAGING");
 if(!branch||branch==="main"||branch==="master")add(blockers,"RENDER_BRANCH_MUST_NOT_BE_PRODUCTION");
 if(autoDeploy)add(blockers,"RENDER_STAGING_AUTO_DEPLOY_MUST_BE_DISABLED");
 if(!plan)add(blockers,"RENDER_COMPUTE_PLAN_REQUIRED");
 if(plan==="free")add(blockers,"RENDER_BACKGROUND_WORKER_HAS_NO_FREE_COMPUTE");
 if(plan&&plan!=="free"){
  const approved=env.RENDER_COST_APPROVED==="true";
  const approvedMonthly=Number(env.RENDER_APPROVED_MONTHLY_COST_USD);
  if(!approved||!Number.isFinite(approvedMonthly)||approvedMonthly<=0||!nonempty(env.RENDER_COST_APPROVAL_REFERENCE)){
   add(blockers,"EXPLICIT_RENDER_COST_APPROVAL_REQUIRED");
  }
 }
 if(env.NEON_STAGING_RUNTIME_ENABLED!=="true")add(blockers,"NEON_STAGING_RUNTIME_GATE_REQUIRED");
 if(env.NEON_STAGING_WORKER_PROCESS_ENABLED!=="true")add(blockers,"NEON_STAGING_WORKER_GATE_REQUIRED");
 const branchName=String(env.NEON_STAGING_BRANCH_NAME||"").trim();
 if(!ALLOWED_BRANCH_NAMES.has(branchName))add(blockers,"NEON_STAGING_BRANCH_NOT_ALLOWLISTED");
 const projectId=String(env.NEON_STAGING_PROJECT_ID||"").trim();
 const branchId=String(env.NEON_STAGING_BRANCH_ID||"").trim();
 const endpointId=String(env.NEON_STAGING_ENDPOINT_ID||"").trim();
 const databaseName=String(env.NEON_STAGING_DATABASE_NAME||"").trim();
 if(!RESOURCE_ID.test(projectId))add(blockers,"NEON_STAGING_PROJECT_ID_REQUIRED");
 if(!/^br-[a-z0-9-]{3,55}$/.test(branchId))add(blockers,"NEON_STAGING_BRANCH_ID_REQUIRED");
 if(!/^ep-[a-z0-9-]{3,55}$/.test(endpointId))add(blockers,"NEON_STAGING_ENDPOINT_ID_REQUIRED");
 if(!/^[a-z_][a-z0-9_]{0,62}$/.test(databaseName))add(blockers,"NEON_STAGING_DATABASE_NAME_INVALID");
 const workerDatabaseUrl=String(env.NEON_WORKER_DATABASE_URL||"").trim();
 const apiDatabaseUrl=String(env.NEON_DATABASE_URL||"").trim();
 let workerDatabase=null;
 try{workerDatabase=new URL(workerDatabaseUrl);}catch{add(blockers,"NEON_WORKER_DATABASE_URL_INVALID");}
 try{
  resolveNeonStagingIdentity({
   env:{...env,NEON_DATABASE_URL:workerDatabaseUrl},
   requireEndpointBinding:true,
   expectedRole:"executive_visuals_worker_login"
  });
 }catch{
  add(blockers,"NEON_STAGING_IDENTITY_NOT_APPROVED");
 }
 if(workerDatabase){
  if(!["postgres:","postgresql:"].includes(workerDatabase.protocol)||
     decodeURIComponent(workerDatabase.username)!=="executive_visuals_worker_login"||
     !workerDatabase.hostname.includes("-pooler.")||
     decodeURIComponent(workerDatabase.pathname.replace(/^\//,""))!==databaseName||
     workerDatabase.hostname.split(".")[0].replace(/-pooler$/,"")!==endpointId){
   add(blockers,"NEON_WORKER_DATABASE_IDENTITY_MISMATCH");
  }
  if(workerDatabaseUrl===apiDatabaseUrl)add(blockers,"NEON_WORKER_DATABASE_CREDENTIALS_NOT_SEPARATE");
 }
 const workerEndpoint=String(env.NEON_WORKER_STORAGE_ENDPOINT||"").trim();
 const workerRegion=String(env.NEON_WORKER_STORAGE_REGION||"").trim().toLowerCase();
 const workerKey=String(env.NEON_WORKER_STORAGE_ACCESS_KEY_ID||"").trim();
 const workerSecret=String(env.NEON_WORKER_STORAGE_SECRET_ACCESS_KEY||"");
 const workerBucket=String(env.NEON_WORKER_STORAGE_BUCKET||"").trim();
 let parsedStorage=null;
 try{parsedStorage=new URL(workerEndpoint);}catch{add(blockers,"NEON_WORKER_STORAGE_ENDPOINT_INVALID");}
 if(parsedStorage&&(parsedStorage.protocol!=="https:"||!parsedStorage.hostname.startsWith(branchId+".storage.")))add(blockers,"NEON_WORKER_STORAGE_BRANCH_MISMATCH");
 if(!/^[a-z0-9]+(?:-[a-z0-9]+){1,3}$/.test(workerRegion))add(blockers,"NEON_WORKER_STORAGE_REGION_INVALID");
 if(!nonempty(workerKey)||!nonempty(workerSecret))add(blockers,"NEON_WORKER_STORAGE_CREDENTIALS_REQUIRED");
 if(workerKey===String(env.NEON_STORAGE_ACCESS_KEY_ID||"").trim()||
    workerSecret===String(env.NEON_STORAGE_SECRET_ACCESS_KEY||""))add(blockers,"NEON_WORKER_STORAGE_CREDENTIALS_NOT_SEPARATE");
 if(workerBucket!=="executive-visuals-media")add(blockers,"NEON_WORKER_BUCKET_NOT_CANONICAL_PRIVATE_BUCKET");
 if(env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&env.RENDER_REMOTE_EXECUTION_APPROVED!=="true")add(blockers,"REMOTE_PROVIDER_EXECUTION_APPROVAL_REQUIRED");
 if(env.VIDEO_GATEWAY_ALLOW_REMOTE!=="true")warnings.push("REMOTE_PROVIDER_EXECUTION_DISABLED");
 if(plan&&plan!=="free"&&env.RENDER_COST_APPROVED==="true")warnings.push("PAID_RENDER_COMPUTE_EXPLICITLY_APPROVED");
 return Object.freeze({
  ready:blockers.length===0,
  serviceType:serviceType||null,
  plan:plan||null,
  branch:branch||null,
  neonBranch:branchName||null,
  workerDatabaseRole:"executive_visuals_worker_login",
  workerBucket:workerBucket||null,
  blockers:Object.freeze(blockers),
  warnings:Object.freeze(warnings),
  secretsExposed:false
 });
}

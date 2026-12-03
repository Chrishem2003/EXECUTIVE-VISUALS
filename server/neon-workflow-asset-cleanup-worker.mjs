import { randomUUID } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(code,message)=>Object.assign(new Error(message),{code});

export function createNeonWorkflowAssetCleanupWorker({
 workerId=randomUUID(),repository,storage,leaseSeconds=90,claimLimit=25,onEvent=()=>{}
}={}){
 if(!UUID.test(String(workerId||"")))throw new Error("Workflow asset cleanup worker requires a UUID identity.");
 for(const [name,fn] of [["claimCleanup",repository?.claimCleanup],["completeCleanup",repository?.completeCleanup],["retryCleanup",repository?.retryCleanup],["claimObjectCleanup",repository?.claimObjectCleanup],["completeObjectCleanup",repository?.completeObjectCleanup],["retryObjectCleanup",repository?.retryObjectCleanup]])
  if(typeof fn!=="function")throw new Error("Workflow asset cleanup worker requires repository."+name+".");
 if(typeof storage?.remove!=="function")throw new Error("Workflow asset cleanup worker requires private object removal.");
 if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new Error("Workflow asset cleanup lease must be between 15 and 900 seconds.");
 if(!Number.isInteger(claimLimit)||claimLimit<1||claimLimit>100)throw new Error("Workflow asset cleanup claim limit must be between 1 and 100.");
 if(typeof onEvent!=="function")throw new Error("Workflow asset cleanup event handler must be a function.");

 function emit(type,details={}){
  try{onEvent(Object.freeze({type,workerId,...details}));}catch{}
 }
 async function runCycle(){
  const rows=await repository.claimCleanup({workerId,leaseSeconds,limit:claimLimit});
  if(!Array.isArray(rows))throw fail("NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT","Cleanup claim must return an array.");
  const objectRows=rows.length<claimLimit?await repository.claimObjectCleanup({workerId,leaseSeconds,limit:claimLimit-rows.length}):[];
  if(!Array.isArray(objectRows))throw fail("NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT","Object cleanup claim must return an array.");
  if(rows.length===0&&objectRows.length===0)return Object.freeze({claimed:false,finished:false,status:"idle"});
  let completed=0,retried=0,objectsCompleted=0,objectsRetried=0;
  for(const row of rows){
   if(!row||!UUID.test(String(row.assetId||""))||!UUID.test(String(row.ownerId||""))||
      !UUID.test(String(row.projectId||""))||!UUID.test(String(row.leaseToken||""))||
      !["cancelled","expired"].includes(row.uploadState)||typeof row.objectPath!=="string"||
      !row.objectPath.startsWith(row.ownerId+"/"+row.projectId+"/"+row.assetId+"/")||
      !/^[A-Za-z0-9._-]{1,180}$/.test(row.objectPath.slice((row.ownerId+"/"+row.projectId+"/"+row.assetId+"/").length))){
    throw fail("NEON_WORKFLOW_ASSET_CLEANUP_INVALID_CLAIM","Cleanup claim identity is invalid; no object was removed.");
   }
   try{
    const removed=await storage.remove(row.objectPath);
    if(removed!==true)throw fail("NEON_WORKFLOW_ASSET_STORAGE_DELETE_FAILED","Private object storage did not acknowledge cleanup.");
    const committed=await repository.completeCleanup({assetId:row.assetId,workerId,leaseToken:row.leaseToken});
    if(committed!==true)throw fail("NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST","Cleanup lease was lost before completion could be recorded.");
    completed++;emit("workflow.asset.cleanup.completed",{assetId:row.assetId,attempt:row.attempt});
   }catch(error){
    if(error?.code==="NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST")throw error;
    const errorCode=String(error?.code||"STORAGE_DELETE_FAILED").toUpperCase().replace(/[^A-Z0-9_]/g,"").slice(0,100)||"STORAGE_DELETE_FAILED";
    const retriedLease=await repository.retryCleanup({assetId:row.assetId,workerId,leaseToken:row.leaseToken,errorCode});
    if(retriedLease!==true)throw fail("NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST","Cleanup lease was lost while scheduling a retry.");
    retried++;emit("workflow.asset.cleanup.retry_recorded",{assetId:row.assetId,attempt:row.attempt,errorCode});
   }
  }
  for(const row of objectRows){
   const parts=String(row?.objectPath||"").split("/");
   if(!row||!UUID.test(String(row.id||""))||!UUID.test(String(row.ownerId||""))||
      !UUID.test(String(row.projectId||""))||!UUID.test(String(row.leaseToken||""))||
      parts.length!==4||parts[0]!==row.ownerId||parts[1]!==row.projectId||!UUID.test(parts[2])||
      !/^attempt-[0-9a-f-]{36}\.[A-Za-z0-9]{1,8}$/i.test(parts[3])){
    throw fail("NEON_WORKFLOW_ASSET_CLEANUP_INVALID_CLAIM","Object cleanup claim identity is invalid; no object was removed.");
   }
   try{
    const removed=await storage.remove(row.objectPath);
    if(removed!==true)throw fail("NEON_WORKFLOW_ASSET_STORAGE_DELETE_FAILED","Private object storage did not acknowledge orphan cleanup.");
    const committed=await repository.completeObjectCleanup({id:row.id,workerId,leaseToken:row.leaseToken});
    if(committed!==true)throw fail("NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST","Object cleanup lease was lost before completion could be recorded.");
    objectsCompleted++;emit("workflow.asset.object_cleanup.completed",{cleanupId:row.id,attempt:row.attempt});
   }catch(error){
    if(error?.code==="NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST")throw error;
    const errorCode=String(error?.code||"STORAGE_DELETE_FAILED").toUpperCase().replace(/[^A-Z0-9_]/g,"").slice(0,100)||"STORAGE_DELETE_FAILED";
    const retriedLease=await repository.retryObjectCleanup({id:row.id,workerId,leaseToken:row.leaseToken,errorCode});
    if(retriedLease!==true)throw fail("NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST","Object cleanup lease was lost while scheduling a retry.");
    objectsRetried++;emit("workflow.asset.object_cleanup.retry_recorded",{cleanupId:row.id,attempt:row.attempt,errorCode});
   }
  }
  const totalRetried=retried+objectsRetried;
  return Object.freeze({claimed:true,finished:true,status:totalRetried?"retry_recorded":"completed",
   completed, retried, objectsCompleted, objectsRetried});
 }
 }
 return Object.freeze({
  workerId,runCycle,
  // Expired leases are reclaimed atomically by claimCleanup with SKIP LOCKED.
  async recoverExpired(){return 0;}
 });
}

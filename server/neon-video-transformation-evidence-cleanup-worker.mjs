import {randomUUID} from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVIDENCE_PATH=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/operator-reviews\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp|pdf|txt|vtt|json)$/i;

export function createNeonVideoTransformationEvidenceCleanupWorker({
 repository,storage,workerId="evidence-cleanup-"+randomUUID(),leaseSeconds=60,
 retryBaseSeconds=30,retryMaxSeconds=3600
}={}){
 if(!repository||typeof repository.claim!=="function"||typeof repository.complete!=="function"||
    typeof repository.fail!=="function"||typeof repository.recoverExpired!=="function")
  throw new Error("Evidence cleanup worker requires a lease-fenced durable repository.");
 if(!storage||storage.bucket!=="executive-visuals-media"||typeof storage.remove!=="function"||typeof storage.checkReadiness!=="function")
  throw new Error("Evidence cleanup worker requires private object storage with delete and readiness operations.");
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||
    !Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>600||
    !Number.isInteger(retryBaseSeconds)||retryBaseSeconds<1||retryBaseSeconds>3600||
    !Number.isInteger(retryMaxSeconds)||retryMaxSeconds<retryBaseSeconds||retryMaxSeconds>86400)
  throw new Error("Evidence cleanup worker configuration is invalid.");
 return Object.freeze({
  async runCycle(){
   const task=await repository.claim({workerId,leaseSeconds});
   if(!task)return Object.freeze({claimed:false,finished:false,status:"idle"});
   try{
    if(!UUID.test(String(task.actorId||""))||!EVIDENCE_PATH.test(String(task.objectPath||""))||!task.objectPath.toLowerCase().startsWith(task.actorId.toLowerCase()+"/"))
     throw Object.assign(new Error("Cleanup lease contains an invalid actor-scoped evidence object key."),{code:"CLEANUP_OBJECT_SCOPE_INVALID"});
    const removed=await storage.remove(task.objectPath);
    if(removed!==true)throw Object.assign(new Error("Private evidence delete was not confirmed by storage."),{code:"NEON_STORAGE_DELETE_NOT_CONFIRMED"});
    const completed=await repository.complete({cleanupId:task.cleanupId,workerId,leaseToken:task.leaseToken});
    return Object.freeze({claimed:true,finished:completed,status:completed?"succeeded":"lease_lost"});
   }catch(error){
    const exponent=Math.max(0,Math.min(10,task.attempts-1));
    const retryDelaySeconds=Math.min(retryMaxSeconds,retryBaseSeconds*(2**exponent));
    const state=await repository.fail({cleanupId:task.cleanupId,workerId,leaseToken:task.leaseToken,
     errorCode:error?.code||"NEON_STORAGE_DELETE_FAILED",retryDelaySeconds});
    return Object.freeze({claimed:true,finished:false,status:state});
   }
  },
  async recoverExpired(limit=100){return repository.recoverExpired(limit);},
  async checkReadiness(){
   const [database,objectStorage]=await Promise.all([repository.checkReadiness(),storage.checkReadiness()]);
   return Object.freeze({ready:database?.ready===true&&objectStorage?.ready===true&&objectStorage?.storage==="private"&&objectStorage?.provider==="neon-object-storage",database,storage:objectStorage});
  },
  workerId
 });
}

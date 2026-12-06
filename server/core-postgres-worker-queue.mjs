import { randomUUID } from "node:crypto";
import { withCorePostgresActorTransaction } from "./core-postgres-project-repository.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const required=(value,label,max=128)=>{
 if(typeof value!=="string"||!value.trim()||value.length>max)throw new TypeError(label+" must be a non-empty string of at most "+max+" characters.");
 return value.trim();
};
const bounded=(value,label,min,max)=>{
 if(!Number.isInteger(value)||value<min||value>max)throw new TypeError(label+" must be an integer between "+min+" and "+max+".");
 return value;
};
function json(value,label){
 if(value===null||value===undefined)return null;
 if(typeof value!=="object"||Array.isArray(value))throw new TypeError(label+" must be an object or null.");
 const serialized=JSON.stringify(value);
 if(Buffer.byteLength(serialized,"utf8")>256*1024)throw new TypeError(label+" exceeds the 256 KiB limit.");
 return serialized;
}
function mapJob(row,leaseToken){
 return row?Object.freeze({
  id:row.id,ownerId:row.owner_id,projectId:row.project_id,jobType:row.job_type,
  status:row.status,progress:Number(row.progress||0),input:typeof row.input_json==="string"?JSON.parse(row.input_json):row.input_json,
  output:row.output_json?typeof row.output_json==="string"?JSON.parse(row.output_json):row.output_json:null,
  error:row.error_json?typeof row.error_json==="string"?JSON.parse(row.error_json):row.error_json:null,
  attemptCount:Number(row.attempt_count||0),maxAttempts:Number(row.max_attempts||0),
  availableAt:row.available_at,leaseOwner:row.lease_owner,leaseExpiresAt:row.lease_expires_at,
  leaseHeartbeatAt:row.lease_heartbeat_at,leaseToken, cancelRequestedAt:row.cancel_requested_at,
  createdAt:row.created_at,updatedAt:row.updated_at,startedAt:row.started_at,completedAt:row.completed_at
 }):null;
}

/** Server-only queue client. Claims and terminal writes are fenced by a fresh lease token. */
export function createCorePostgresWorkerQueue({pool,idFactory=randomUUID}={}){
 if(!pool||typeof pool.query!=="function"||typeof pool.connect!=="function")throw new TypeError("Core PostgreSQL worker queue requires a pg-compatible pool.");
 return Object.freeze({
  async claim(workerId,{leaseSeconds=90,jobTypes=null}={}){
   const worker=required(workerId,"workerId");
   bounded(leaseSeconds,"leaseSeconds",15,900);
   if(jobTypes!==null&&(!Array.isArray(jobTypes)||jobTypes.length<1||jobTypes.length>100||jobTypes.some(x=>typeof x!=="string"||!x.trim()||x.length>128)||new Set(jobTypes).size!==jobTypes.length))throw new TypeError("jobTypes must contain 1 to 100 unique non-empty strings.");
   const token=idFactory();
   if(!UUID.test(String(token)))throw new TypeError("idFactory must return a UUID lease token.");
   const result=await pool.query("SELECT * FROM executive_visuals_core.claim_next_job_v1($1,$2,$3,$4::text[])",[worker,token,leaseSeconds,jobTypes]);
   if(!Array.isArray(result.rows)||result.rows.length>1)throw Object.assign(new Error("Worker claim returned an invalid result."),{code:"CORE_POSTGRES_WORKER_INVALID_CLAIM"});
   const row=result.rows[0];
   if(!row)return null;
   if(row.status!=="running"||row.lease_owner!==worker||row.lease_token!==token||!row.lease_expires_at)throw Object.assign(new Error("Worker claim did not return the requested fenced lease."),{code:"CORE_POSTGRES_WORKER_INVALID_LEASE"});
   return mapJob(row,token);
  },
  async renew(jobId,workerId,leaseToken,{leaseSeconds=90}={}){
   const id=required(jobId,"jobId",256),worker=required(workerId,"workerId"),token=required(leaseToken,"leaseToken",64);
   if(!UUID.test(token))throw new TypeError("leaseToken must be a UUID.");
   bounded(leaseSeconds,"leaseSeconds",15,900);
   const result=await pool.query("SELECT executive_visuals_core.renew_job_lease_v1($1,$2,$3,$4) AS renewed",[id,worker,token,leaseSeconds]);
   return result.rows?.[0]?.renewed===true;
  },
  async assertLease(jobId,workerId,leaseToken){
   const id=required(jobId,"jobId",256),worker=required(workerId,"workerId"),token=required(leaseToken,"leaseToken",64);
   if(!UUID.test(token))throw new TypeError("leaseToken must be a UUID.");
   const result=await pool.query("SELECT executive_visuals_core.assert_job_lease_v1($1,$2,$3) AS valid",[id,worker,token]);
   return result.rows?.[0]?.valid===true;
  },
  async cancellationRequested(jobId,workerId,leaseToken){
   const id=required(jobId,"jobId",256),worker=required(workerId,"workerId"),token=required(leaseToken,"leaseToken",64);
   if(!UUID.test(token))throw new TypeError("leaseToken must be a UUID.");
   const result=await pool.query("SELECT executive_visuals_core.job_cancellation_requested_v1($1,$2,$3) AS requested",[id,worker,token]);
   return result.rows?.[0]?.requested===true;
  },
  async pauseForApproval(jobId,workerId,leaseToken,{details=null}={}){
   const id=required(jobId,"jobId",256),worker=required(workerId,"workerId"),token=required(leaseToken,"leaseToken",64);
   if(!UUID.test(token))throw new TypeError("leaseToken must be a UUID.");
   const detailsJson=json(details,"approval details");
   const result=await pool.query("SELECT executive_visuals_core.pause_job_for_approval_v1($1,$2,$3,$4) AS paused",[id,worker,token,detailsJson]);
   return result.rows?.[0]?.paused===true;
  },
  async settle(jobId,workerId,leaseToken,{status,output=null,error=null,retryDelaySeconds=0}={}){
   const id=required(jobId,"jobId",256),worker=required(workerId,"workerId"),token=required(leaseToken,"leaseToken",64);
   if(!UUID.test(token))throw new TypeError("leaseToken must be a UUID.");
   if(!["succeeded","partial","failed","blocked","cancelled","needs_input","retry"].includes(status))throw new TypeError("Unsupported worker settlement status.");
   bounded(retryDelaySeconds,"retryDelaySeconds",0,86400);
   const outputJson=json(output,"output"),errorJson=json(error,"error");
   const result=await pool.query("SELECT executive_visuals_core.settle_job_v1($1,$2,$3,$4,$5,$6,$7) AS settled",[id,worker,token,status,outputJson,errorJson,retryDelaySeconds]);
   return result.rows?.[0]?.settled===true;
  },
  async recoverExpired({limit=100}={}){
   bounded(limit,"limit",1,1000);
   const result=await pool.query("SELECT executive_visuals_core.recover_expired_jobs_v1($1) AS recovered",[limit]);
   return Number(result.rows?.[0]?.recovered||0);
  },
  async cancel(actorId,jobId){
   const id=required(jobId,"jobId",256);
   return withCorePostgresActorTransaction(pool,actorId,async client=>{
    const result=await client.query("SELECT executive_visuals_core.request_job_cancellation_v1($1) AS status",[id]);
    return result.rows?.[0]?.status??null;
   });
  }
 });
}

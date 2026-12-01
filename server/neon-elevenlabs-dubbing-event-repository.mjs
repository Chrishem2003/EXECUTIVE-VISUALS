const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const text=(value,label,max=128)=>{
 if(typeof value!=="string"||!value.trim()||value.length>max)throw new TypeError(label+" is required and must be bounded.");
 return value.trim();
};
const HASH=/^[a-f0-9]{64}$/i;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Neon/PostgreSQL durable inbox for verified ElevenLabs Dubbing v2 events.
 * Table access is intentionally hidden behind SECURITY DEFINER RPCs; the API
 * role can enqueue only, while the worker role can claim and finish leases.
 */
export function createNeonElevenLabsDubbingEventRepository({pool}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Neon dubbing event repository requires a pg-compatible pool.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){
   const safe=fail(String(error?.message||"Neon dubbing event operation failed.").slice(0,240),"NEON_DUBBING_EVENT_DATABASE_ERROR");
   safe.sqlState=typeof error?.code==="string"?error.code:null;throw safe;
  }
 }
 return Object.freeze({
  async enqueueDubbingWebhookEvent(input={}){
   const eventKey=text(input.eventKey,"Dubbing event hash",64);
   if(!HASH.test(eventKey))throw new TypeError("Dubbing event hash must be SHA-256.");
   const eventType=text(input.eventType,"Dubbing event type",64);
   const projectId=text(input.providerProjectId,"Provider project ID",120);
   const languageId=input.providerLanguageId===null?null:text(input.providerLanguageId,"Provider language ID",120);
   if(!["dubbing_project_ready","dubbing_project_failed","dubbing_language_completed","dubbing_language_failed"].includes(eventType))throw new TypeError("Unsupported Dubbing event type.");
   if(eventType.startsWith("dubbing_language_")!==Boolean(languageId))throw new TypeError("Dubbing event type and language identifier do not match.");
   const timestamp=Number(input.eventTimestamp);
   if(!Number.isFinite(timestamp)||timestamp<=0)throw new TypeError("Dubbing event timestamp is invalid.");
   const result=await query("select * from executive_visuals.enqueue_dubbing_webhook_event_v1($1,$2,$3,$4,$5)",[eventKey,eventType,projectId,languageId,timestamp]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.event_id||""))||typeof row.inserted!=="boolean")throw fail("Neon did not return a valid durable webhook receipt.","NEON_DUBBING_EVENT_INVALID_RECEIPT");
   return Object.freeze({eventId:row.event_id,inserted:row.inserted});
  },
  async claimDubbingWebhookEvent({workerId,leaseSeconds=900}={}){
   text(workerId,"Dubbing worker ID");
   if(!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900)throw new TypeError("Dubbing event lease must be between 30 and 900 seconds.");
   const result=await query("select * from executive_visuals.claim_dubbing_webhook_event_v1($1,$2)",[workerId,leaseSeconds]);
   if(!Array.isArray(result.rows)||result.rows.length>1)throw fail("Neon returned an invalid Dubbing event claim.","NEON_DUBBING_EVENT_INVALID_CLAIM");
   const row=result.rows[0];
   if(!row)return null;
   if(!UUID.test(String(row.id||""))||!UUID.test(String(row.lease_token||""))||!HASH.test(String(row.event_key||""))||typeof row.event_type!=="string"){
    throw fail("Neon returned a Dubbing event without a valid lease token.","NEON_DUBBING_EVENT_INVALID_CLAIM");
   }
   return Object.freeze({...row});
  },
  async assertDubbingWebhookEventLease({eventId,workerId,leaseToken}={}){
   if(!UUID.test(String(eventId||""))||!UUID.test(String(leaseToken||"")))throw new TypeError("Dubbing event ID and lease token must be UUIDs.");
   const result=await query("select executive_visuals.assert_dubbing_webhook_event_lease_v1($1::uuid,$2,$3::uuid) as valid",[eventId,text(workerId,"Dubbing worker ID"),leaseToken]);
   return result.rows?.[0]?.valid===true;
  },
  async renewDubbingWebhookEventLease({eventId,workerId,leaseToken,leaseSeconds=900}={}){
   if(!UUID.test(String(eventId||""))||!UUID.test(String(leaseToken||""))||!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900)throw new TypeError("Dubbing event lease renewal input is invalid.");
   const result=await query("select executive_visuals.renew_dubbing_webhook_event_lease_v1($1::uuid,$2,$3::uuid,$4) as renewed",[eventId,text(workerId,"Dubbing worker ID"),leaseToken,leaseSeconds]);
   return result.rows?.[0]?.renewed===true;
  },
  async finishDubbingWebhookEvent({eventId,workerId,leaseToken}={}){
   if(!UUID.test(String(eventId||""))||!UUID.test(String(leaseToken||"")))throw new TypeError("Dubbing event ID and lease token must be UUIDs.");
   const result=await query("select executive_visuals.finish_dubbing_webhook_event_v1($1::uuid,$2,$3::uuid) as changed",[eventId,text(workerId,"Dubbing worker ID"),leaseToken]);
   if(result.rows?.[0]?.changed!==true)throw fail("Dubbing event lease was lost before acknowledgement.","NEON_DUBBING_EVENT_LEASE_LOST");
   return true;
  },
  async retryDubbingWebhookEvent({eventId,workerId,leaseToken,errorCode,retryable=true}={}){
   if(!UUID.test(String(eventId||""))||!UUID.test(String(leaseToken||""))||typeof retryable!=="boolean")throw new TypeError("Dubbing event retry identity is invalid.");
   const code=text(errorCode||"DUBBING_EVENT_FAILED","Dubbing error code",100);
   const result=await query("select executive_visuals.retry_dubbing_webhook_event_v1($1::uuid,$2,$3::uuid,$4,$5) as changed",[eventId,text(workerId,"Dubbing worker ID"),leaseToken,code,retryable]);
   if(result.rows?.[0]?.changed!==true)throw fail("Dubbing event lease was lost before retry scheduling.","NEON_DUBBING_EVENT_LEASE_LOST");
   return true;
  }
 });
}

/** Combine the Neon inbox with a separately reviewed tenant-scoped task repository. */
export function composeNeonElevenLabsDubbingRepository({eventRepository,taskRepository}={}){
 if(!eventRepository||typeof eventRepository.enqueueDubbingWebhookEvent!=="function"||typeof eventRepository.claimDubbingWebhookEvent!=="function")throw new TypeError("Dubbing repository composition requires the Neon event inbox.");
 if(!object(taskRepository))throw new TypeError("Dubbing repository composition requires a tenant-scoped task repository.");
 const methods=["findDubbingTaskByProviderIds","markDubbingProjectState","markDubbingTaskState","claimDubbingReconciliationBatch","finishDubbingReconciliationTask"];
 for(const name of methods)if(typeof taskRepository[name]!=="function")throw new TypeError("Tenant-scoped Dubbing task repository requires "+name+".");
 return Object.freeze({...eventRepository,...taskRepository});
}

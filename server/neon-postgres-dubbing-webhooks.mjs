const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});

export function createNeonDubbingWebhookRepository({pool}={}){
 if(typeof pool?.query!=="function")throw new TypeError("Neon dubbing webhook repository requires a PostgreSQL pool.");
 return Object.freeze({
  async ingest(event){
   if(!event||event.provider!=="elevenlabs"||!HASH.test(String(event.eventHash||""))||
      typeof event.providerProjectId!=="string"||typeof event.eventType!=="string"||
      !Number.isSafeInteger(event.eventTimestamp)||!event.eventData||typeof event.eventData!=="object")
    throw fail("Verified ElevenLabs webhook event is malformed.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
   const result=await pool.query(
    "select * from executive_visuals.ingest_elevenlabs_dubbing_webhook($1,$2,$3,$4,$5,$6::jsonb)",
    [event.eventHash,event.eventType,event.providerProjectId,event.providerLanguageId||null,event.eventTimestamp,JSON.stringify(event.eventData)]
   );
   const row=result.rows?.[0];
   if(!row||row.accepted!==true||!UUID.test(String(row.event_id||"")))throw fail("Neon did not confirm durable webhook inbox insertion.","ELEVENLABS_WEBHOOK_INBOX_UNAVAILABLE");
   return Object.freeze({accepted:true,replayed:row.replayed===true,eventId:row.event_id});
  },
  async claim(workerId,leaseSeconds=90){
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)
    throw fail("Webhook worker identity or lease is invalid.","ELEVENLABS_WEBHOOK_WORKER_INVALID");
   const result=await pool.query("select * from executive_visuals.claim_elevenlabs_dubbing_webhook($1,$2)",[workerId,leaseSeconds]);
   const row=result.rows?.[0];
   if(!row)return null;
   if(!UUID.test(String(row.id||""))||!UUID.test(String(row.claim_token||""))||
      !UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_scope_id||""))||
      typeof row.event_type!=="string"||typeof row.provider_project_id!=="string")
    throw fail("Neon returned an invalid webhook inbox lease.","ELEVENLABS_WEBHOOK_CLAIM_INVALID");
   return Object.freeze({
    id:row.id,claimToken:row.claim_token,ownerId:row.owner_id,projectScopeId:row.project_scope_id,
    eventType:row.event_type,providerProjectId:row.provider_project_id,
    providerLanguageId:row.provider_language_id||null,attemptCount:Number(row.attempt_count)||0
   });
  },
  async renew({eventId,workerId,claimToken,leaseSeconds=90}={}){
   if(!UUID.test(String(eventId||""))||!UUID.test(String(claimToken||""))||
      typeof workerId!=="string"||!workerId.trim()||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)
    throw fail("Webhook inbox renewal arguments are invalid.","ELEVENLABS_WEBHOOK_RENEW_INVALID");
   const result=await pool.query(
    "select executive_visuals.renew_elevenlabs_dubbing_webhook($1::uuid,$2,$3::uuid,$4) as renewed",
    [eventId,workerId,claimToken,leaseSeconds]
   );
   return result.rows?.[0]?.renewed===true;
  },
  async finish({eventId,workerId,claimToken,state,errorCode=null,retrySeconds=0}={}){
   if(!UUID.test(String(eventId||""))||!UUID.test(String(claimToken||""))||
      typeof workerId!=="string"||!workerId.trim()||
      !["queued","processed","reconciliation_required"].includes(state)||
      !Number.isInteger(retrySeconds)||retrySeconds<0||retrySeconds>86400)
    throw fail("Webhook inbox completion arguments are invalid.","ELEVENLABS_WEBHOOK_FINISH_INVALID");
   const result=await pool.query(
    "select executive_visuals.finish_elevenlabs_dubbing_webhook($1::uuid,$2,$3::uuid,$4,$5,$6) as finished",
    [eventId,workerId,claimToken,state,errorCode,retrySeconds]
   );
   if(result.rows?.[0]?.finished!==true)throw fail("Webhook inbox completion lost its claim lease.","ELEVENLABS_WEBHOOK_LEASE_LOST");
   return true;
  },
  async checkReadiness(){
   const result=await pool.query(`select
    to_regclass('executive_visuals.provider_webhook_inbox') is not null as inbox_ready,
    to_regclass('executive_visuals.provider_audio_webhook_targets') is not null as targets_ready,
    to_regprocedure('executive_visuals.ingest_elevenlabs_dubbing_webhook(text,text,text,text,bigint,jsonb)') is not null as ingest_ready,
    to_regprocedure('executive_visuals.claim_elevenlabs_dubbing_webhook(text,integer)') is not null as claim_ready,
    to_regprocedure('executive_visuals.finish_elevenlabs_dubbing_webhook(uuid,text,uuid,text,text,integer)') is not null as finish_ready,
    to_regprocedure('executive_visuals.renew_elevenlabs_dubbing_webhook(uuid,text,uuid,integer)') is not null as renew_ready`);
   const row=result.rows?.[0]||{};
   const ready=row.inbox_ready===true&&row.targets_ready===true&&row.ingest_ready===true&&row.claim_ready===true&&row.finish_ready===true&&row.renew_ready===true;
   return Object.freeze({configured:true,ready,checks:Object.freeze({inbox:row.inbox_ready===true,targets:row.targets_ready===true,ingest:row.ingest_ready===true,claim:row.claim_ready===true,finish:row.finish_ready===true,renew:row.renew_ready===true})});
  }
 });
}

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



/**
 * Neon repository for the durable audio-submission ledger used by the
 * governed ElevenLabs adapter and Dubbing v2 completion worker.
 */
export function createNeonElevenLabsDubbingTaskRepository({pool}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Neon Dubbing task repository requires a pg-compatible pool.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){
   const safe=fail(String(error?.message||"Neon Dubbing task operation failed.").slice(0,240),"NEON_DUBBING_TASK_DATABASE_ERROR");
   safe.sqlState=typeof error?.code==="string"?error.code:null;throw safe;
  }
 }
 const taskValue=row=>row?.task&&object(row.task)?Object.freeze(row.task):null;
 return Object.freeze({
  async recordDubbingSubmission(input={}){
   const ownerId=text(input.ownerId,"Dubbing owner ID",64),projectScopeId=text(input.projectScopeId,"Dubbing project scope",64);
   if(!UUID.test(ownerId)||!UUID.test(projectScopeId))throw new TypeError("Dubbing submission requires canonical owner and project UUIDs.");
   const operation=text(input.operation,"Dubbing operation",80),requestHash=text(input.requestHash,"Dubbing request hash",64);
   if(!HASH.test(requestHash))throw new TypeError("Dubbing request hash must be SHA-256.");
   const sourceAssetId=text(input.sourceAssetId,"Dubbing source asset ID",64);
   if(!UUID.test(sourceAssetId))throw new TypeError("Dubbing source asset ID must be a UUID.");
   const providerProjectId=input.providerProjectId??input.projectId??null;
   const providerLanguageId=input.languageId??null;
   const result=await query(
    "select * from executive_visuals.record_dubbing_submission_v1($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7,$8,$9,$10::numeric,$11,$12,$13)",
    [ownerId,projectScopeId,operation,requestHash,sourceAssetId,providerProjectId,providerLanguageId,
     text(input.targetLanguage,"Dubbing target language",20),input.sourceLanguage??null,
     Number(input.sourceAudioSeconds),input.quoteId??null,text(input.reservationId,"Dubbing reservation ID",200),
     text(input.rateCardVersion,"Dubbing rate card version",120)]
   );
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.submission_id||""))||typeof row.created!=="boolean")throw fail("Neon returned an invalid Dubbing submission journal receipt.","NEON_DUBBING_TASK_INVALID_RECEIPT");
   return Object.freeze({created:row.created,submissionId:row.submission_id});
  },
  async persistDubbingTask(input={}){
   const ownerId=text(input.ownerId,"Dubbing owner ID",64),projectScopeId=text(input.projectScopeId,"Dubbing project scope",64);
   const requestHash=text(input.requestHash,"Dubbing request hash",64);
   const providerProjectId=text(input.providerProjectId??input.projectId,"Provider dubbing project ID",120);
   const providerLanguageId=text(input.languageId,"Provider dubbing language ID",120);
   if(!UUID.test(ownerId)||!UUID.test(projectScopeId)||!HASH.test(requestHash))throw new TypeError("Dubbing task persistence scope or hash is invalid.");
   const result=await query("select executive_visuals.persist_dubbing_submission_v1($1::uuid,$2::uuid,$3,$4,$5) as persisted",
    [ownerId,projectScopeId,requestHash,providerProjectId,providerLanguageId]);
   if(result.rows?.[0]?.persisted!==true)throw fail("Neon could not persist the provider project/language handles against the submission journal.","NEON_DUBBING_TASK_PERSIST_FAILED");
   return Object.freeze({persisted:true});
  },
  async getDubbingTask({projectId,languageId,ownerId,projectScopeId}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectScopeId||"")))throw new TypeError("Dubbing task lookup requires owner and project UUIDs.");
   const result=await query("select executive_visuals.get_dubbing_task_v1($1,$2,$3::uuid,$4::uuid) as task",
    [text(projectId,"Provider dubbing project ID",120),text(languageId,"Provider dubbing language ID",120),ownerId,projectScopeId]);
   return taskValue(result.rows?.[0]);
  },
  async resolveDubbingProject({providerProjectId,ownerId,projectScopeId}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectScopeId||"")))throw new TypeError("Dubbing project lookup requires owner and project UUIDs.");
   const result=await query("select executive_visuals.resolve_dubbing_project_v1($1,$2::uuid,$3::uuid) as project",
    [text(providerProjectId,"Provider dubbing project ID",120),ownerId,projectScopeId]);
   return result.rows?.[0]?.project&&object(result.rows[0].project)?Object.freeze(result.rows[0].project):null;
  },
  async claimDubbingCompletion({projectId,languageId,ownerId,projectScopeId}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectScopeId||"")))throw new TypeError("Dubbing completion claim requires owner and project UUIDs.");
   const result=await query("select executive_visuals.claim_dubbing_completion_v1($1,$2,$3::uuid,$4::uuid) as claimed",
    [text(projectId,"Provider dubbing project ID",120),text(languageId,"Provider dubbing language ID",120),ownerId,projectScopeId]);
   return Object.freeze({claimed:result.rows?.[0]?.claimed===true});
  },
  async markDubbingState({ownerId,projectId,projectScopeId,languageId,state,assetId=null,errorCode=null}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectScopeId||"")))throw new TypeError("Dubbing state update requires owner and project UUIDs.");
   if(assetId!==null&&!UUID.test(String(assetId)))throw new TypeError("Dubbing output asset ID must be a UUID.");
   const result=await query("select executive_visuals.mark_dubbing_task_state_v1($1::uuid,$2::uuid,$3,$4,$5,$6::uuid,$7) as changed",
    [ownerId,projectScopeId,text(projectId,"Provider dubbing project ID",120),text(languageId,"Provider dubbing language ID",120),text(state,"Dubbing task state",40),assetId,errorCode]);
   if(result.rows?.[0]?.changed!==true)throw fail("Neon could not update the owner-scoped Dubbing task state.","NEON_DUBBING_TASK_STATE_FAILED");
   return true;
  },
  async markDubbingTaskState({ownerId,projectScopeId,providerProjectId,languageId,state,errorCode=null}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectScopeId||"")))throw new TypeError("Dubbing task state update requires owner and project UUIDs.");
   const result=await query("select executive_visuals.mark_dubbing_task_state_v1($1::uuid,$2::uuid,$3,$4,$5,null::uuid,$6) as changed",
    [ownerId,projectScopeId,text(providerProjectId,"Provider dubbing project ID",120),text(languageId,"Provider dubbing language ID",120),text(state,"Dubbing task state",40),errorCode]);
   if(result.rows?.[0]?.changed!==true)throw fail("Neon could not update the owner-scoped Dubbing task state.","NEON_DUBBING_TASK_STATE_FAILED");
   return true;
  },
  async findDubbingTaskByProviderIds({providerProjectId,languageId}={}){
   const result=await query("select executive_visuals.find_dubbing_task_by_provider_ids_v1($1,$2) as task",
    [text(providerProjectId,"Provider dubbing project ID",120),text(languageId,"Provider dubbing language ID",120)]);
   return taskValue(result.rows?.[0]);
  },
  async markDubbingProjectState({providerProjectId,state}={}){
   const result=await query("select executive_visuals.mark_dubbing_project_state_v1($1,$2) as changed",
    [text(providerProjectId,"Provider dubbing project ID",120),text(state,"Dubbing project state",40)]);
   const changed=result.rows?.[0]?.changed;
   if(!Number.isSafeInteger(changed)||changed<0)throw fail("Neon returned an invalid Dubbing project state receipt.","NEON_DUBBING_PROJECT_STATE_INVALID");
   return changed;
  },
  async claimDubbingReconciliationBatch({workerId,limit=20,leaseSeconds=900}={}){
   text(workerId,"Dubbing worker ID");
   if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900)throw new TypeError("Dubbing reconciliation claim bounds are invalid.");
   const result=await query("select * from executive_visuals.claim_dubbing_reconciliation_batch_v1($1,$2,$3)",[workerId,limit,leaseSeconds]);
   if(!Array.isArray(result.rows)||result.rows.length>limit)throw fail("Neon returned an invalid Dubbing reconciliation batch.","NEON_DUBBING_RECONCILIATION_INVALID");
   return Object.freeze(result.rows.map(row=>{
    if(!UUID.test(String(row.task_id||""))||!UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_scope_id||""))||!UUID.test(String(row.lease_token||"")))throw fail("Neon returned a Dubbing reconciliation task without valid tenant scope or lease.","NEON_DUBBING_RECONCILIATION_INVALID");
    return Object.freeze({id:row.task_id,provider:row.provider,ownerId:row.owner_id,projectScopeId:row.project_scope_id,
     providerProjectId:row.provider_project_id,languageId:row.provider_language_id,sourceAssetId:row.source_asset_id,
     sourceAudioSeconds:Number(row.source_audio_seconds),reservationId:row.reservation_id,operation:row.operation,
     requestHash:row.request_hash,rateCardVersion:row.rate_card_version,state:row.state,lease_token:row.lease_token});
   }));
  },
  async finishDubbingReconciliationTask({taskId,workerId,leaseToken,status,errorCode=null}={}){
   if(!UUID.test(String(taskId||""))||!UUID.test(String(leaseToken||"")))throw new TypeError("Dubbing reconciliation task and lease IDs must be UUIDs.");
   const result=await query("select executive_visuals.finish_dubbing_reconciliation_task_v1($1::uuid,$2,$3::uuid,$4,$5) as changed",
    [taskId,text(workerId,"Dubbing worker ID"),leaseToken,text(status,"Dubbing reconciliation status",40),errorCode]);
   if(result.rows?.[0]?.changed!==true)throw fail("Dubbing reconciliation lease was lost before acknowledgement.","NEON_DUBBING_RECONCILIATION_LEASE_LOST");
   return true;
  }
 });
}

/** Combine the Neon inbox with a separately reviewed tenant-scoped task repository. */
export function composeNeonElevenLabsDubbingRepository({eventRepository,taskRepository}={}){
 if(!eventRepository||typeof eventRepository.enqueueDubbingWebhookEvent!=="function"||typeof eventRepository.claimDubbingWebhookEvent!=="function")throw new TypeError("Dubbing repository composition requires the Neon event inbox.");
 if(!object(taskRepository))throw new TypeError("Dubbing repository composition requires a tenant-scoped task repository.");
 const methods=["recordDubbingSubmission","persistDubbingTask","getDubbingTask","resolveDubbingProject","claimDubbingCompletion","markDubbingState","findDubbingTaskByProviderIds","markDubbingProjectState","markDubbingTaskState","claimDubbingReconciliationBatch","finishDubbingReconciliationTask"];
 for(const name of methods)if(typeof taskRepository[name]!=="function")throw new TypeError("Tenant-scoped Dubbing task repository requires "+name+".");
 return Object.freeze({...eventRepository,...taskRepository});
}

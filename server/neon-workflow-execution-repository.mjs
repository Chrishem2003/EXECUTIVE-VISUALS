const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=(value)=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});

function boundedObject(value,label,maxBytes=1024*1024){
  if(!object(value))throw new Error(label+" must be a JSON object.");
  if(Buffer.byteLength(JSON.stringify(value),"utf8")>maxBytes)throw new Error(label+" exceeds the 1 MiB limit.");
}
function requiredId(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function requiredText(value,label,max=256){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and must be bounded.");return value;}

export function createNeonWorkflowExecutionRepository({pool}={}){
  if(!pool||typeof pool.query!=="function")throw new Error("Neon workflow execution repository requires a pg-compatible pool.");
  async function query(sql,values=[]){
    try{return await pool.query(sql,values);}
    catch(error){const safe=fail(String(error?.message||"Neon workflow execution request failed.").slice(0,300),"NEON_WORKFLOW_DATABASE_ERROR");safe.sqlState=typeof error?.code==="string"?error.code:null;throw safe;}
  }
  return Object.freeze({
    async create({runId,workflowId,ownerId,projectId=null,revision,snapshotHash,snapshot,nodes,maxAttempts=3}={}){
      requiredId(runId,"Workflow run ID");requiredId(workflowId,"Workflow ID");requiredId(ownerId,"Owner ID");
      if(projectId!==null)requiredId(projectId,"Project ID");
      if(!Number.isSafeInteger(revision)||revision<1)throw new Error("Workflow revision must be a positive integer.");
      if(!HASH.test(String(snapshotHash||"")))throw new Error("Workflow snapshot hash must be SHA-256.");
      boundedObject(snapshot,"Workflow snapshot");
      if(!Array.isArray(nodes)||nodes.length<1||nodes.length>500)throw new Error("Workflow execution requires 1–500 node records.");
      const seen=new Set();
      const safeNodes=nodes.map(node=>{
        if(!object(node))throw new Error("Workflow node record must be an object.");
        const nodeId=requiredText(node.nodeId,"Workflow node ID");
        if(seen.has(nodeId))throw new Error("Workflow node IDs must be unique.");
        seen.add(nodeId);
        const status=node.status??"pending";
        if(!["pending","skipped"].includes(status))throw new Error("Initial workflow node status is invalid.");
        if(node.output!==undefined&&node.output!==null)boundedObject(node.output,"Workflow node output");
        return {nodeId,status,...(node.output?{output:node.output}:{})};
      });
      if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new Error("Maximum attempts must be between 1 and 10.");
      const result=await query(
        "select * from executive_visuals.create_workflow_execution_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7::jsonb,$8::jsonb,$9)",
        [runId,workflowId,ownerId,projectId,revision,snapshotHash.toLowerCase(),JSON.stringify(snapshot),JSON.stringify(safeNodes),maxAttempts]
      );
      const row=result.rows?.[0];
      if(!row||row.run_id!==runId||!UUID.test(String(row.job_id||""))||typeof row.status!=="string"||typeof row.replayed!=="boolean"){
        throw fail("Neon workflow creation returned an invalid durable receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({runId:row.run_id,jobId:row.job_id,status:row.status,replayed:row.replayed});
    },
    async get({runId,ownerId}={}){
      requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");
      const result=await query("select executive_visuals.get_workflow_execution_v1($1::uuid,$2::uuid) as execution",[runId,ownerId]);
      const value=result.rows?.[0]?.execution??null;
      if(value===null)return null;
      if(!object(value)||!object(value.run)||!Array.isArray(value.nodes)||value.run.id!==runId||value.run.ownerId!==ownerId){
        throw fail("Neon workflow read returned an invalid or mismatched execution.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({run:Object.freeze(value.run),nodes:Object.freeze(value.nodes.map(node=>Object.freeze(node)))});
    },
    async list({workflowId,ownerId}={}){
      requiredId(workflowId,"Workflow ID");requiredId(ownerId,"Owner ID");
      const result=await query("select executive_visuals.list_workflow_executions_v1($1::uuid,$2::uuid) as executions",[workflowId,ownerId]);
      const value=result.rows?.[0]?.executions??[];
      if(!Array.isArray(value)||value.length>50||value.some(item=>!object(item)||!UUID.test(String(item.id||""))||
        item.workflowId!==workflowId||item.ownerId!==ownerId||!object(item.snapshot))){
        throw fail("Neon workflow list returned invalid owner-scoped records.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze(value.map(item=>Object.freeze(item)));
    },
    async resumeAfterApproval({runId,ownerId,nodeId,approverId,approvalKey,approvalOutput,maxAttempts=3}={}){
      requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");requiredId(approverId,"Approver ID");
      requiredText(nodeId,"Workflow node ID");
      requiredText(approvalKey,"Approval idempotency key",180);
      if(approvalKey.length<8)throw new Error("Approval idempotency key must contain at least 8 characters.");
      boundedObject(approvalOutput,"Workflow approval output",64*1024);
      if(approvalOutput.approved!==true||approvalOutput.approvedBy!==approverId)throw new Error("Approval output must explicitly identify the authenticated approver.");
      if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new Error("Maximum attempts must be between 1 and 10.");
      const result=await query("select * from executive_visuals.resume_workflow_after_approval_v1($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::jsonb,$7)",
        [runId,ownerId,nodeId,approverId,approvalKey,JSON.stringify(approvalOutput),maxAttempts]);
      const row=result.rows?.[0];
      if(!row)return null;
      if(!UUID.test(String(row.job_id||""))||row.status!=="queued"||typeof row.replayed!=="boolean"){
        throw fail("Neon workflow approval returned an invalid resume receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({jobId:row.job_id,status:row.status,replayed:row.replayed});
    },
    async setRunState({jobId,workerId,leaseToken,runId,status,error=null}={}){
      requiredId(jobId,"Job ID");requiredId(runId,"Workflow run ID");requiredId(leaseToken,"Lease token");requiredText(workerId,"Worker ID",128);
      if(!["running","awaiting_approval","completed","partial","failed","blocked","cancelled"].includes(status))throw new Error("Workflow run status is invalid.");
      if(error!==null)boundedObject(error,"Workflow run error",64*1024);
      const result=await query("select executive_visuals.set_workflow_run_state_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6::jsonb) as changed",
        [jobId,workerId,leaseToken,runId,status,error===null?null:JSON.stringify(error)]);
      return result.rows?.[0]?.changed===true;
    },
    async setNodeState({jobId,workerId,leaseToken,runId,nodeId,expectedStatus,status,attempt,input=null,output=null,error=null}={}){
      requiredId(jobId,"Job ID");requiredId(runId,"Workflow run ID");requiredId(leaseToken,"Lease token");requiredText(workerId,"Worker ID",128);requiredText(nodeId,"Workflow node ID");
      const states=["pending","running","completed","failed","blocked","awaiting_approval","skipped"];
      if(!states.includes(expectedStatus)||!states.includes(status))throw new Error("Workflow node state is invalid.");
      if(!Number.isSafeInteger(attempt)||attempt<0||attempt>1000)throw new Error("Workflow node attempt is invalid.");
      for(const [label,value] of [["input",input],["output",output],["error",error]])if(value!==null)boundedObject(value,"Workflow node "+label,64*1024);
      const result=await query("select executive_visuals.set_workflow_node_state_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb) as changed",
        [jobId,workerId,leaseToken,runId,nodeId,expectedStatus,status,attempt,input===null?null:JSON.stringify(input),output===null?null:JSON.stringify(output),error===null?null:JSON.stringify(error)]);
      return result.rows?.[0]?.changed===true;
    },
    async cancel({runId,ownerId,projectId,actorId,cancellationKey}={}){
      requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");requiredId(projectId,"Project ID");requiredId(actorId,"Actor ID");
      requiredText(cancellationKey,"Workflow cancellation idempotency key",180);
      if(cancellationKey.length<8||!/^[A-Za-z0-9._:-]+$/.test(cancellationKey))throw new Error("Workflow cancellation idempotency key is invalid.");
      const result=await query("select * from executive_visuals.cancel_workflow_execution_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)",
        [runId,ownerId,projectId,actorId,cancellationKey]);
      const row=result.rows?.[0];
      const allowedStatuses=new Set(["not_found","queued","running","awaiting_approval","completed","partial","failed","blocked","cancelled","cancellation_requested"]);
      if(!row||row.run_id!==runId||!(row.job_id===null||UUID.test(String(row.job_id||"")))||
         typeof row.status!=="string"||!allowedStatuses.has(row.status)||
         typeof row.cancellation_requested!=="boolean"||typeof row.replayed!=="boolean"||
         typeof row.reason!=="string"){
        throw fail("Neon workflow cancellation returned an invalid receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({runId:row.run_id,jobId:row.job_id,status:row.status,
        cancellationRequested:row.cancellation_requested,replayed:row.replayed,reason:row.reason});
    },
    async recordUsage({jobId,workerId,leaseToken,runId,nodeId,idempotencyKey,usage}={}) {
      requiredId(jobId,"Job ID");requiredId(leaseToken,"Lease token");requiredId(runId,"Workflow run ID");
      requiredText(workerId,"Worker ID",128);requiredText(nodeId,"Workflow node ID",256);
      requiredText(idempotencyKey,"Workflow usage idempotency key",220);
      if(idempotencyKey.length<8)throw new Error("Workflow usage idempotency key must contain at least 8 characters.");
      if(!object(usage))throw new Error("Workflow usage must be a JSON object.");
      const allowed=new Set(["provider","model","capability","promptTokens","completionTokens","totalTokens","inputCharacters","outputCharacters","durationMs","estimatedCostMicros","currency","pricingRevision","evidence"]);
      if(Object.keys(usage).some(key=>!allowed.has(key)))throw new Error("Workflow usage contains an unsupported field.");
      const safe={provider:requiredText(usage.provider,"Usage provider",100),model:requiredText(usage.model,"Usage model",160),capability:requiredText(usage.capability,"Usage capability",120)};
      for(const [key,max] of [["promptTokens",1e12],["completionTokens",1e12],["totalTokens",1e12],["inputCharacters",1e12],["outputCharacters",1e12],["durationMs",86400000],["estimatedCostMicros",1e12]]) {
        const value=usage[key];
        if(value!==undefined&&value!==null){if(!Number.isSafeInteger(value)||value<0||value>max)throw new Error("Workflow usage "+key+" must be a bounded non-negative integer.");safe[key]=value;}
      }
      if(safe.promptTokens!==undefined&&safe.completionTokens!==undefined&&safe.totalTokens!==undefined&&safe.totalTokens!==safe.promptTokens+safe.completionTokens)throw new Error("Workflow usage token totals do not reconcile.");
      if(usage.currency!==undefined&&usage.currency!==null){if(typeof usage.currency!=="string"||!/^[A-Z]{3}$/.test(usage.currency))throw new Error("Workflow usage currency must be ISO-4217.");safe.currency=usage.currency;}
      if(safe.estimatedCostMicros!==undefined&&safe.currency===undefined)throw new Error("Estimated usage cost requires an ISO-4217 currency.");
      if(usage.pricingRevision!==undefined&&usage.pricingRevision!==null)safe.pricingRevision=requiredText(usage.pricingRevision,"Pricing revision",120);
      const proof=usage.evidence??{};
      const evidenceKeys=new Set(["evidenceType","evidenceId","evidenceReference","providerTaskId","usageId"]);
      if(!object(proof)||Object.keys(proof).some(key=>!evidenceKeys.has(key))||Buffer.byteLength(JSON.stringify(proof),"utf8")>4000)throw new Error("Workflow usage evidence must contain only bounded, non-sensitive receipt fields.");
      const safeEvidence={};
      for(const [key,value] of Object.entries(proof)){
        if(typeof value!=="string"||!value.trim()||value.length>1000)throw new Error("Workflow usage evidence fields must be non-empty bounded strings.");
        safeEvidence[key]=value;
      }
      safe.evidence=safeEvidence;
      if(Buffer.byteLength(JSON.stringify(safe),"utf8")>8000)throw new Error("Workflow usage record exceeds the 8 KiB limit.");
      const result=await query("select * from executive_visuals.record_workflow_usage_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6,$7::jsonb)",[jobId,workerId,leaseToken,runId,nodeId,idempotencyKey,JSON.stringify(safe)]);
      const row=result.rows?.[0];
      if(!row)throw fail("Workflow usage was not recorded because the active lease or running node could not be verified.","WORKFLOW_LEASE_LOST");
      if(!UUID.test(String(row.event_id||""))||typeof row.replayed!=="boolean")throw fail("Neon workflow usage recording returned an invalid receipt.","NEON_WORKFLOW_INVALID_USAGE_RECEIPT");
      return Object.freeze({eventId:row.event_id,replayed:row.replayed});
    },
    async checkReadiness(){
      const result=await query("select current_user::text as role_name,to_regclass('executive_visuals.workflow_runs') is not null as runs_ready,to_regclass('executive_visuals.workflow_node_runs') is not null as nodes_ready,to_regprocedure('executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)') is not null as create_ready,to_regprocedure('executive_visuals.get_workflow_execution_v1(uuid,uuid)') is not null as read_ready,to_regprocedure('executive_visuals.list_workflow_executions_v1(uuid,uuid)') is not null as list_ready,to_regprocedure('executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)') is not null as resume_ready,to_regprocedure('executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)') is not null as run_state_ready,to_regprocedure('executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)') is not null as node_state_ready,to_regprocedure('executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text)') is not null as cancel_ready,to_regclass('executive_visuals.workflow_usage_events') is not null as usage_table_ready,to_regprocedure('executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb)') is not null as usage_record_ready,has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb)'),'EXECUTE') as worker_usage_allowed,has_function_privilege('executive_visuals_api_login',to_regprocedure('executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb)'),'EXECUTE') as api_usage_allowed,has_function_privilege(current_user,'executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE') as api_create_allowed,has_function_privilege(current_user,'executive_visuals.get_workflow_execution_v1(uuid,uuid)','EXECUTE') as api_read_allowed,has_function_privilege(current_user,'executive_visuals.list_workflow_executions_v1(uuid,uuid)','EXECUTE') as api_list_allowed,has_function_privilege(current_user,'executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)','EXECUTE') as api_resume_allowed,has_function_privilege(current_user,'executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text)','EXECUTE') as api_cancel_allowed,has_function_privilege(current_user,'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE') as worker_run_allowed,has_function_privilege(current_user,'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE') as worker_node_allowed");
      const row=result.rows?.[0];
      const schemaReady=row?.runs_ready===true&&row?.nodes_ready===true&&row?.create_ready===true&&row?.read_ready===true&&row?.list_ready===true&&row?.resume_ready===true&&row?.run_state_ready===true&&row?.node_state_ready===true&&row?.cancel_ready===true;
      const roleName=String(row?.role_name||"");
      const apiRoleReady=roleName==="executive_visuals_api_login"&&row?.api_create_allowed===true&&row?.api_read_allowed===true&&row?.api_list_allowed===true&&row?.api_resume_allowed===true&&row?.api_cancel_allowed===true&&row?.worker_run_allowed===false&&row?.worker_node_allowed===false;
      const workerRoleReady=roleName==="executive_visuals_worker_login"&&row?.worker_run_allowed===true&&row?.worker_node_allowed===true&&row?.api_create_allowed===false&&row?.api_read_allowed===false&&row?.api_list_allowed===false&&row?.api_resume_allowed===false&&row?.api_cancel_allowed===false;
      const usageLedgerReady=row?.usage_table_ready===true&&row?.usage_record_ready===true&&
        row?.worker_usage_allowed===true&&row?.api_usage_allowed===false;
      return Object.freeze({backend:"neon-postgres",configured:true,ready:schemaReady&&(apiRoleReady||workerRoleReady),schemaReady,usageLedgerReady,roleName,roleKind:apiRoleReady?"api":workerRoleReady?"worker":"unrecognized",apiRoleReady,workerRoleReady,usageExecuteAllowed:roleName==="executive_visuals_worker_login"&&row?.worker_usage_allowed===true,durableAcrossDeploys:true});
    }
  });
}

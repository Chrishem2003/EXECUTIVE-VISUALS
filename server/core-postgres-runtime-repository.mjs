import { createHash, randomUUID } from "node:crypto";
import { CorePostgresPermissionError, WorkspaceRevisionConflictError, withCorePostgresActorTransaction } from "./core-postgres-project-repository.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const RUN_STATUSES = new Set(["queued","running","awaiting_approval","completed","partial","failed","blocked","cancelled"]);
const NODE_STATUSES = new Set(["pending","running","completed","failed","blocked","awaiting_approval","skipped"]);
const NODE_TRANSITIONS = Object.freeze({
  pending: new Set(["running","skipped"]),
  running: new Set(["completed","failed","blocked","awaiting_approval","skipped"]),
  awaiting_approval: new Set(["running","failed","blocked","skipped"]),
  blocked: new Set(["running","skipped"]),
  failed: new Set(["running","skipped"]),
  completed: new Set(),
  skipped: new Set()
});
const RUN_TRANSITIONS = Object.freeze({
  queued: new Set(["running","awaiting_approval","failed","blocked","cancelled"]),
  running: new Set(["awaiting_approval","completed","partial","failed","blocked","cancelled"]),
  awaiting_approval: new Set(["running","blocked","failed","cancelled"]),
  blocked: new Set(["queued","cancelled"]),
  partial: new Set(["queued"]),
  failed: new Set(["queued"]),
  completed: new Set(),
  cancelled: new Set()
});
const text = (value,label,max=512) => {
  if(typeof value!=="string"||!value.trim()||value.length>max) throw new TypeError(label+" must be a non-empty string of at most "+max+" characters.");
  return value.trim();
};
const optionalText = (value,label,max=512) => value===null||value===undefined||value===""?null:text(value,label,max);
const json = (value,label) => {
  const result=JSON.stringify(value);
  if(result===undefined) throw new TypeError(label+" must be JSON serializable.");
  if(Buffer.byteLength(result,"utf8")>2*1024*1024) throw new TypeError(label+" exceeds the 2 MiB limit.");
  return result;
};
const parse = (value,fallback={}) => value===null||value===undefined||value===""?fallback:typeof value==="string"?JSON.parse(value):value;
function canonical(value){
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}
const digest=value=>createHash("sha256").update(canonical(value),"utf8").digest("hex");
function mapAsset(row){return row?{id:row.id,ownerId:row.owner_id,projectId:row.project_id,originalName:row.original_name,mediaType:row.media_type,byteSize:Number(row.byte_size),sha256:row.sha256,storagePath:row.storage_path,derivativeOf:row.derivative_of,metadata:parse(row.metadata_json),createdAt:row.created_at,deletedAt:row.deleted_at}:null;}
function mapWorkflow(row){return row?{id:row.id,ownerId:row.owner_id,projectId:row.project_id,name:row.name,revision:Number(row.revision),graph:parse(row.graph_json),graphHash:row.graph_hash,createdAt:row.created_at,updatedAt:row.updated_at}:null;}
function mapJob(row){return row?{id:row.id,ownerId:row.owner_id,projectId:row.project_id,jobType:row.job_type,status:row.status,progress:Number(row.progress),input:parse(row.input_json),output:parse(row.output_json,null),error:parse(row.error_json,null),idempotencyKey:row.idempotency_key,attemptCount:Number(row.attempt_count),maxAttempts:Number(row.max_attempts),availableAt:row.available_at,createdAt:row.created_at,updatedAt:row.updated_at,startedAt:row.started_at,completedAt:row.completed_at}:null;}
function mapRun(row){return row?{id:row.id,workflowId:row.workflow_id,ownerId:row.owner_id,projectId:row.project_id,workflowRevision:Number(row.workflow_revision),snapshotHash:row.snapshot_hash,snapshot:parse(row.snapshot_json),status:row.status,jobId:row.job_id,error:parse(row.error_json,null),createdAt:row.created_at,updatedAt:row.updated_at,completedAt:row.completed_at}:null;}
function mapNode(row){return {id:row.id,runId:row.run_id,nodeId:row.node_id,status:row.status,attempt:Number(row.attempt),input:parse(row.input_json),output:parse(row.output_json,null),error:parse(row.error_json,null),startedAt:row.started_at,completedAt:row.completed_at};}

export class CorePostgresRuntimeTransitionError extends Error {
  constructor(message,code="CORE_POSTGRES_INVALID_TRANSITION"){super(message);this.name="CorePostgresRuntimeTransitionError";this.code=code;}
}

export function createCorePostgresRuntimeRepository(pool,{idFactory=randomUUID}={}){
  if(!pool||typeof pool.connect!=="function")throw new TypeError("A PostgreSQL pool with connect() is required.");
  return Object.freeze({
    async ensureActorIdentity(actorId,{email,authSource="supabase"}={}){
      const actor=text(actorId,"actorId",256);
      const safeEmail=text(email,"email",320);
      if(!["supabase","local"].includes(authSource))throw new TypeError("authSource must be supabase or local.");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const result=await client.query(
          `INSERT INTO executive_visuals_core.users (id,email,auth_source)
           VALUES ($1,$2,$3)
           ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email,auth_source=EXCLUDED.auth_source
           RETURNING id,email,auth_source`,
          [actor,safeEmail,authSource]
        );
        if(!result.rows[0])throw new CorePostgresPermissionError("Authenticated identity could not be provisioned.");
        return {id:result.rows[0].id,email:result.rows[0].email,authSource:result.rows[0].auth_source};
      });
    },
    async createAsset(actorId,input){
      const id=text(input?.id,"asset.id",256);
      const projectId=optionalText(input?.projectId,"asset.projectId",256);
      const originalName=text(input?.originalName,"asset.originalName",180);
      const mediaType=text(input?.mediaType,"asset.mediaType",128).toLowerCase();
      if(!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mediaType))throw new TypeError("asset.mediaType must be a valid MIME type.");
      if(!Number.isSafeInteger(input.byteSize)||input.byteSize<0||input.byteSize>Number.MAX_SAFE_INTEGER)throw new TypeError("asset.byteSize must be a non-negative safe integer.");
      const sha256=text(input.sha256,"asset.sha256",64).toLowerCase();
      if(!SHA256.test(sha256))throw new TypeError("asset.sha256 must be a 64-character hexadecimal digest.");
      const storagePath=text(input.storagePath,"asset.storagePath",1024);
      const storageParts=storagePath.split("/");
      const storageNamespace=projectId??String(actorId).trim();
      if(storageParts.length<2||storageParts.length>12||storageParts[0]!==storageNamespace||storageParts.some(part=>!part||part==="."||part===".."||!/^[A-Za-z0-9._-]{1,180}$/.test(part)))throw new TypeError("asset.storagePath must be a normalized object key scoped to its owner or project.");
      const derivativeOf=optionalText(input.derivativeOf,"asset.derivativeOf",256);
      const metadata=json(input.metadata??{},"asset.metadata");
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        if(derivativeOf){
          const source=await client.query("SELECT id,owner_id,project_id FROM executive_visuals_core.assets WHERE id=$1 AND deleted_at IS NULL LIMIT 1",[derivativeOf]);
          if(!source.rows[0]||source.rows[0].owner_id!==String(actorId).trim()||source.rows[0].project_id!==projectId)throw new CorePostgresPermissionError("Derivative source asset is not accessible in this tenant.");
        }
        const result=await client.query(
          `INSERT INTO executive_visuals_core.assets
            (id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path,derivative_of,metadata_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path,derivative_of,metadata_json,created_at,deleted_at`,
          [id,String(actorId).trim(),projectId,originalName,mediaType,input.byteSize,sha256,storagePath,derivativeOf,metadata]
        );
        if(!result.rows[0])throw new CorePostgresPermissionError("Asset registration was not permitted.");
        return mapAsset(result.rows[0]);
      });
    },
    async getAsset(actorId,assetId){
      const id=text(assetId,"assetId",256);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(`SELECT id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path,derivative_of,metadata_json,created_at,deleted_at FROM executive_visuals_core.assets WHERE id=$1 AND deleted_at IS NULL LIMIT 1`,[id]);
        return mapAsset(result.rows[0]);
      });
    },
    async listAssets(actorId,projectId){
      const id=text(projectId,"projectId",256);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(`SELECT id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path,derivative_of,metadata_json,created_at,deleted_at FROM executive_visuals_core.assets WHERE project_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC,id ASC`,[id]);
        return result.rows.map(mapAsset);
      });
    },
    async createWorkflow(actorId,input){
      const id=text(input?.id,"workflow.id",256);
      const projectId=optionalText(input?.projectId,"workflow.projectId",256);
      const name=text(input?.name,"workflow.name",180);
      if(!input.graph||typeof input.graph!=="object"||Array.isArray(input.graph))throw new TypeError("workflow.graph must be an object.");
      const graphJson=json(input.graph,"workflow.graph");
      const graphHash=digest(input.graph);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(
          `INSERT INTO executive_visuals_core.workflows (id,owner_id,project_id,name,revision,graph_json,graph_hash)
           VALUES ($1,$2,$3,$4,1,$5,$6)
           RETURNING id,owner_id,project_id,name,revision,graph_json,graph_hash,created_at,updated_at`,
          [id,String(actorId).trim(),projectId,name,graphJson,graphHash]
        );
        if(!result.rows[0])throw new CorePostgresPermissionError("Workflow creation was not permitted.");
        return mapWorkflow(result.rows[0]);
      });
    },
    async getWorkflow(actorId,workflowId){
      const id=text(workflowId,"workflowId",256);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(`SELECT id,owner_id,project_id,name,revision,graph_json,graph_hash,created_at,updated_at FROM executive_visuals_core.workflows WHERE id=$1 LIMIT 1`,[id]);
        return mapWorkflow(result.rows[0]);
      });
    },
    async listWorkflows(actorId,projectId){
      const id=text(projectId,"projectId",256);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(`SELECT id,owner_id,project_id,name,revision,graph_json,graph_hash,created_at,updated_at FROM executive_visuals_core.workflows WHERE project_id=$1 ORDER BY updated_at DESC,id ASC`,[id]);
        return result.rows.map(mapWorkflow);
      });
    },
    async updateWorkflow(actorId,workflowId,{name,graph,expectedRevision}={}){
      const id=text(workflowId,"workflowId",256);
      if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1)throw new TypeError("expectedRevision must be a positive safe integer.");
      if(!graph||typeof graph!=="object"||Array.isArray(graph))throw new TypeError("workflow.graph must be an object.");
      const graphJson=json(graph,"workflow.graph"),graphHash=digest(graph);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(
          `UPDATE executive_visuals_core.workflows SET name=$2,graph_json=$3,graph_hash=$4,revision=revision+1,updated_at=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
           WHERE id=$1 AND revision=$5 RETURNING id,owner_id,project_id,name,revision,graph_json,graph_hash,created_at,updated_at`,
          [id,text(name,"workflow.name",180),graphJson,graphHash,expectedRevision]
        );
        if(result.rows[0])return mapWorkflow(result.rows[0]);
        const current=await client.query("SELECT revision FROM executive_visuals_core.workflows WHERE id=$1",[id]);
        if(!current.rows[0])return null;
        throw new WorkspaceRevisionConflictError(expectedRevision,Number(current.rows[0].revision));
      });
    },
    async enqueueWorkflowRun(actorId,{workflowId,runId=idFactory(),jobId=idFactory(),idempotencyKey,maxAttempts=2}={}){
      const workflow=text(workflowId,"workflowId",256);
      const key=text(idempotencyKey,"idempotencyKey",256);
      if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new TypeError("maxAttempts must be an integer from 1 to 10.");
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const selected=await client.query(`SELECT id,owner_id,project_id,name,revision,graph_json,graph_hash,created_at,updated_at FROM executive_visuals_core.workflows WHERE id=$1 LIMIT 1`,[workflow]);
        const wf=mapWorkflow(selected.rows[0]);
        if(!wf)throw new CorePostgresPermissionError("Workflow is unavailable to this actor.");
        const input={workflowId:wf.id,workflowRevision:wf.revision,snapshotHash:wf.graphHash,runId};
        const inserted=await client.query(
          `INSERT INTO executive_visuals_core.jobs (id,owner_id,project_id,job_type,status,progress,input_json,idempotency_key,attempt_count,max_attempts)
           VALUES ($1,$2,$3,'workflow.execute','queued',0,$4,$5,0,$6)
           ON CONFLICT (owner_id,idempotency_key) DO NOTHING
           RETURNING id,owner_id,project_id,job_type,status,progress,input_json,output_json,error_json,idempotency_key,attempt_count,max_attempts,available_at,created_at,updated_at,started_at,completed_at`,
          [jobId,String(actorId).trim(),wf.projectId,json(input,"job.input"),key,maxAttempts]
        );
        let job=mapJob(inserted.rows[0]);
        let run;
        if(job){
          const runInsert=await client.query(
            `INSERT INTO executive_visuals_core.workflow_runs (id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$8)
             RETURNING id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id,error_json,created_at,updated_at,completed_at`,
            [runId,wf.id,String(actorId).trim(),wf.projectId,wf.revision,wf.graphHash,json(wf.graph,"workflow snapshot"),job.id]
          );
          run=mapRun(runInsert.rows[0]);
          await client.query(`INSERT INTO executive_visuals_core.job_events (job_id,owner_id,event_type,event_json) VALUES ($1,$2,'workflow.queued',$3)`,[job.id,String(actorId).trim(),json({runId:run.id,workflowId:wf.id},"job event")]);
        }else{
          const existing=await client.query(`SELECT id,owner_id,project_id,job_type,status,progress,input_json,output_json,error_json,idempotency_key,attempt_count,max_attempts,available_at,created_at,updated_at,started_at,completed_at FROM executive_visuals_core.jobs WHERE owner_id=$1 AND idempotency_key=$2 LIMIT 1`,[String(actorId).trim(),key]);
          job=mapJob(existing.rows[0]);
          if(!job)throw new CorePostgresRuntimeTransitionError("Idempotency key is already reserved but its job is not visible.","CORE_POSTGRES_IDEMPOTENCY_CONFLICT");
          if(job.input?.workflowId!==wf.id)throw new CorePostgresRuntimeTransitionError("Idempotency key was already used for a different workflow.","CORE_POSTGRES_IDEMPOTENCY_CONFLICT");
          const existingRun=await client.query(`SELECT id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id,error_json,created_at,updated_at,completed_at FROM executive_visuals_core.workflow_runs WHERE job_id=$1 LIMIT 1`,[job.id]);
          run=mapRun(existingRun.rows[0]);
          if(!run)throw new CorePostgresRuntimeTransitionError("Existing idempotent job has no workflow run.","CORE_POSTGRES_RUN_LEDGER_INCOMPLETE");
          if(job.input?.runId!==run.id)throw new CorePostgresRuntimeTransitionError("Idempotency key is already bound to a different workflow run.","CORE_POSTGRES_IDEMPOTENCY_CONFLICT");
        }
        return {job,run,replayed:!inserted.rows[0]};
      });
    },
    async getWorkflowRun(actorId,runId){
      const id=text(runId,"runId",256);
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const result=await client.query(`SELECT id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id,error_json,created_at,updated_at,completed_at FROM executive_visuals_core.workflow_runs WHERE id=$1 LIMIT 1`,[id]);
        if(!result.rows[0])return null;
        const run=mapRun(result.rows[0]);
        const [jobResult,nodeResult]=await Promise.all([
          client.query(`SELECT id,owner_id,project_id,job_type,status,progress,input_json,output_json,error_json,idempotency_key,attempt_count,max_attempts,available_at,created_at,updated_at,started_at,completed_at FROM executive_visuals_core.jobs WHERE id=$1 LIMIT 1`,[run.jobId]),
          client.query(`SELECT id,run_id,node_id,status,attempt,input_json,output_json,error_json,started_at,completed_at FROM executive_visuals_core.workflow_node_runs WHERE run_id=$1 ORDER BY node_id`,[id])
        ]);
        return {...run,job:mapJob(jobResult.rows[0]),nodes:nodeResult.rows.map(mapNode)};
      });
    },
    async transitionWorkflowRun(actorId,runId,nextStatus,{expectedStatus,error=null}={}){
      const id=text(runId,"runId",256);
      if(!RUN_STATUSES.has(nextStatus))throw new TypeError("Unsupported workflow run status.");
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const currentResult=await client.query("SELECT status,job_id FROM executive_visuals_core.workflow_runs WHERE id=$1 LIMIT 1 FOR UPDATE",[id]);
        const current=currentResult.rows[0];
        if(!current)return null;
        if(expectedStatus&&current.status!==expectedStatus)throw new CorePostgresRuntimeTransitionError("Workflow run status changed before this transition.","WORKFLOW_RUN_REVISION_CONFLICT");
        if(!RUN_TRANSITIONS[current.status]?.has(nextStatus))throw new CorePostgresRuntimeTransitionError("Workflow run cannot transition from "+current.status+" to "+nextStatus+".");
        const terminal=["completed","partial","failed","cancelled"].includes(nextStatus);
        const result=await client.query(
          `UPDATE executive_visuals_core.workflow_runs SET status=$2,error_json=$3,updated_at=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),completed_at=CASE WHEN $4 THEN to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END WHERE id=$1 RETURNING id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id,error_json,created_at,updated_at,completed_at`,
          [id,nextStatus,error===null?null:json(error,"run.error"),terminal]
        );
        const jobStatus=({queued:"queued",running:"running",awaiting_approval:"reviewing",completed:"succeeded",partial:"partial",failed:"failed",blocked:"blocked",cancelled:"cancelled"})[nextStatus];
        if(jobStatus)await client.query(`UPDATE executive_visuals_core.jobs SET status=$2,updated_at=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),completed_at=CASE WHEN $3 THEN to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END WHERE id=$1`,[current.job_id,jobStatus,terminal]);
        return mapRun(result.rows[0]);
      });
    },
    async saveWorkflowNodeRun(actorId,{id=idFactory(),runId,nodeId,status,attempt=0,input={},output=null,error=null}={}){
      const run=text(runId,"runId",256),node=text(nodeId,"nodeId",256);
      if(!NODE_STATUSES.has(status))throw new TypeError("Unsupported workflow node status.");
      if(!Number.isSafeInteger(attempt)||attempt<0||attempt>100)throw new TypeError("attempt must be a non-negative integer.");
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const parent=await client.query("SELECT id FROM executive_visuals_core.workflow_runs WHERE id=$1 LIMIT 1 FOR UPDATE",[run]);
        if(!parent.rows[0])return null;
        const currentResult=await client.query("SELECT id,status,attempt FROM executive_visuals_core.workflow_node_runs WHERE run_id=$1 AND node_id=$2 LIMIT 1 FOR UPDATE",[run,node]);
        const current=currentResult.rows[0];
        if(current&&!NODE_TRANSITIONS[current.status]?.has(status))throw new CorePostgresRuntimeTransitionError("Workflow node cannot transition from "+current.status+" to "+status+".");
        if(!current&&status!=="pending"&&status!=="running")throw new CorePostgresRuntimeTransitionError("A workflow node must be created pending or running.");
        const result=current
          ?await client.query(`UPDATE executive_visuals_core.workflow_node_runs SET status=$2,attempt=$3,input_json=$4,output_json=$5,error_json=$6,started_at=CASE WHEN $2='running' THEN COALESCE(started_at,to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ELSE started_at END,completed_at=CASE WHEN $2 IN ('completed','failed','skipped') THEN to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END WHERE id=$1 RETURNING id,run_id,node_id,status,attempt,input_json,output_json,error_json,started_at,completed_at`,[current.id,status,attempt,json(input,"node.input"),output===null?null:json(output,"node.output"),error===null?null:json(error,"node.error")])
          :await client.query(`INSERT INTO executive_visuals_core.workflow_node_runs (id,run_id,node_id,status,attempt,input_json,output_json,error_json,started_at,completed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $4='running' THEN to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,CASE WHEN $4 IN ('completed','failed','skipped') THEN to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END) RETURNING id,run_id,node_id,status,attempt,input_json,output_json,error_json,started_at,completed_at`,[id,run,node,status,attempt,json(input,"node.input"),output===null?null:json(output,"node.output"),error===null?null:json(error,"node.error")]);
        return mapNode(result.rows[0]);
      });
    },
    async appendModelUsageEvent(actorId,input){
      const id=text(input?.id??idFactory(),"usage.id",256);
      const projectId=optionalText(input.projectId,"usage.projectId",256);
      const jobId=optionalText(input.jobId,"usage.jobId",256);
      const workflowRunId=optionalText(input.workflowRunId,"usage.workflowRunId",256);
      const nodeId=optionalText(input.nodeId,"usage.nodeId",256);
      const provider=text(input.provider,"usage.provider",128),capability=text(input.capability,"usage.capability",128),model=text(input.model,"usage.model",256);
      const durationMs=input.durationMs??0;
      if(!Number.isSafeInteger(durationMs)||durationMs<0)throw new TypeError("usage.durationMs must be a non-negative safe integer.");
      const usage=input.usage??{};
      const numeric=(value,label)=>value===undefined||value===null?null:(Number.isSafeInteger(value)&&value>=0?value:(()=>{throw new TypeError(label+" must be a non-negative safe integer.");})());
      return withCorePostgresActorTransaction(pool,actorId,async client=>{
        const actor=String(actorId).trim();
        if(jobId){
          const job=await client.query("SELECT owner_id,project_id FROM executive_visuals_core.jobs WHERE id=$1 LIMIT 1",[jobId]);
          if(!job.rows[0]||job.rows[0].owner_id!==actor||job.rows[0].project_id!==projectId)throw new CorePostgresPermissionError("Usage job reference is outside the actor's tenant.");
        }
        if(workflowRunId){
          const run=await client.query("SELECT owner_id,project_id FROM executive_visuals_core.workflow_runs WHERE id=$1 LIMIT 1",[workflowRunId]);
          if(!run.rows[0]||run.rows[0].owner_id!==actor||run.rows[0].project_id!==projectId)throw new CorePostgresPermissionError("Usage workflow run reference is outside the actor's tenant.");
        }
        const result=await client.query(
          `INSERT INTO executive_visuals_core.model_usage_events (id,owner_id,project_id,job_id,workflow_run_id,node_id,provider,capability,model,prompt_tokens,completion_tokens,total_tokens,duration_ms,estimated_cost_micros)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           RETURNING id,owner_id,project_id,job_id,workflow_run_id,node_id,provider,capability,model,prompt_tokens,completion_tokens,total_tokens,duration_ms,estimated_cost_micros,created_at`,
          [id,String(actorId).trim(),projectId,jobId,workflowRunId,nodeId,provider,capability,model,numeric(usage.promptTokens,"promptTokens"),numeric(usage.completionTokens,"completionTokens"),numeric(usage.totalTokens,"totalTokens"),durationMs,numeric(input.estimatedCostMicros,"estimatedCostMicros")]
        );
        return result.rows[0];
      });
    }
  });
}

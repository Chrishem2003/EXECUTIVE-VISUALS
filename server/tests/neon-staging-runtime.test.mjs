import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingRuntime } from "../neon-staging-runtime.mjs";

const env = {
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  NEON_DATABASE_URL: "postgresql://ev:secret@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
};
const stagingOrigin = "https://staging.example.test";
function acceptanceReceipt({conditionalPutVerified=true}={}) {
 return JSON.stringify({
  schemaVersion:1,provider:"neon-object-storage",privacy:"private",
  endpoint:"https://private.example",bucket:"executive-visuals-media",
  corsOrigin:stagingOrigin,verifiedAt:new Date().toISOString(),
  corsPreflightVerified:true,signedUploadVerified:true,conditionalPutVerified,
  anonymousReadDenied:true,authenticatedReadVerified:true,
  presignedDownloadVerified:true,checksumVerified:true,cleanupVerified:true
 });
}

test("composes private workflow asset upload, verification, registration and download lifecycle",async()=>{
 const assetId="323e4567-e89b-42d3-a456-426614174000";
 const actorId="123e4567-e89b-42d3-a456-426614174000";
 const projectId="223e4567-e89b-42d3-a456-426614174000";
 const calls=[];
 const pool={async query(sql,values){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("reserve_workflow_asset_upload_v1")){calls.push(["reserve",values]);return{rows:[{asset_id:values[0],object_path:values[3],expires_at:"2026-12-03T22:00:00.000Z",replayed:false}]};}
  if(sql.includes("complete_workflow_asset_upload_v1")){calls.push(["complete",values]);return{rows:[{asset_id:values[0],replayed:false}]};}
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  if(sql.includes("get_workflow_asset_v1"))return{rows:[{asset:{id:values[0],ownerId:values[1],projectId:values[2],objectPath:values[1]+"/"+values[2]+"/"+values[0]+"/clip.mp4",
   mediaType:"video/mp4",byteSize:12,sha256:"a".repeat(64),state:"ready"}}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const storage={endpoint:"https://private.example",bucket:"executive-visuals-media",
  async checkReadiness(){return{ready:true,storage:"private"};},
  async createSignedUploadUrl(path,type,ttl){calls.push(["put-url",path,type,ttl]);return"https://private.example/"+path+"?sig=put";},
  async createSignedUrl(path,ttl){calls.push(["get-url",path,ttl]);return"https://private.example/"+path+"?sig=get";},
  async verifyObject(path,options){calls.push(["verify",path,options]);return{path};},
  async remove(path){calls.push(["remove",path]);return true;}
 };
 const runtime=await createNeonStagingRuntime({env:{...env,NEON_STORAGE_CORS_ORIGIN:stagingOrigin,
  NEON_WORKFLOW_ASSET_ACCEPTANCE_RECEIPT:acceptanceReceipt()},pool,storage,workflowAuthorizeProjectWrite:async()=>true});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.assetUploadConfigured,true);
 assert.equal(status.workflowExecution.assetUploadReady,true);
 assert.equal(status.workflowExecution.assetCleanupReady,false);
 assert.equal(runtime.workflowAssetCleanupWorker,null);
 assert.equal(typeof runtime.startWorkflowAssetCleanupWorker,"function");
 const intent=await runtime.workflowAssetUploads.beginUpload({actorId,projectId,originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12});
 assert.equal(intent.method,"PUT");
 assert.match(intent.uploadUrl,/^https:\/\/private/);
 const completed=await runtime.workflowAssetUploads.completeUpload({actorId,projectId,assetId:intent.assetId,originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12,sha256:"a".repeat(64)});
 assert.deepEqual(completed,{assetId:intent.assetId,replayed:false,state:"ready"});
 const download=await runtime.workflowAssetUploads.getDownloadUrl({actorId,projectId,assetId:intent.assetId});
 assert.match(download.downloadUrl,/^https:\/\/private/);
 assert.ok(calls.some(x=>x[0]==="verify"));
 await runtime.close();
});

test("does not report browser asset upload ready until the bucket CORS policy is operator-verified",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const storage={endpoint:"https://private.example",bucket:"executive-visuals-media",async checkReadiness(){return{ready:true};},
  async createSignedUploadUrl(){return"https://private.example/upload";},async createSignedUrl(){return"https://private.example/download";},
  async verifyObject(){return{};},async remove(){return true;}};
 const runtime=await createNeonStagingRuntime({env:{...env,
  NEON_WORKFLOW_ASSET_CORS_VERIFIED:"true",
  NEON_WORKFLOW_ASSET_CONDITIONAL_PUT_VERIFIED:"true"},pool,storage,workflowAuthorizeProjectWrite:async()=>true});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.assetUploadConfigured,true);
 assert.equal(status.workflowExecution.assetUploadReady,false);
 assert.equal(status.workflowExecution.assetUploadBlocker,"WORKFLOW_ASSET_BROWSER_CORS_NOT_VERIFIED");
 assert.equal(status.workflowExecution.assetAcceptance.reason,"WORKFLOW_ASSET_ACCEPTANCE_RECEIPT_MISSING");
 assert.equal(status.workflowExecution.assetDownloadReady,false);
 await assert.rejects(runtime.workflowAssetUploads.beginUpload({actorId:"123e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12}),
  error=>error.code==="WORKFLOW_ASSET_UPLOAD_NOT_READY");
 await assert.rejects(runtime.workflowAssetUploads.getDownloadUrl({actorId:"123e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",assetId:"323e4567-e89b-42d3-a456-426614174000"}),
  error=>error.code==="WORKFLOW_ASSET_DOWNLOAD_NOT_READY");
 await runtime.close();
});

test("keeps asset upload readiness blocked until hosted conditional PUT semantics are verified",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const storage={endpoint:"https://private.example",bucket:"executive-visuals-media",async checkReadiness(){return{ready:true};},
  async createSignedUploadUrl(){return"https://private.example/upload";},async createSignedUrl(){return"https://private.example/download";},
  async verifyObject(){return{};},async remove(){return true;}};
 const runtime=await createNeonStagingRuntime({env:{...env,NEON_STORAGE_CORS_ORIGIN:stagingOrigin,
  NEON_WORKFLOW_ASSET_ACCEPTANCE_RECEIPT:acceptanceReceipt({conditionalPutVerified:false})},pool,storage,workflowAuthorizeProjectWrite:async()=>true});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.assetAcceptance.valid,true);
 assert.equal(status.workflowExecution.assetDownloadReady,true);
 assert.equal(status.workflowExecution.assetUploadReady,false);
 assert.equal(status.workflowExecution.assetUploadBlocker,"WORKFLOW_ASSET_CONDITIONAL_PUT_NOT_VERIFIED");
 await assert.rejects(runtime.workflowAssetUploads.beginUpload({actorId:"123e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12}),
  error=>error.code==="WORKFLOW_ASSET_UPLOAD_NOT_READY");
 await runtime.close();
});

test("composes durable workflow execution storage but never advertises dispatch before executor integration",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 assert.equal(typeof runtime.workflowExecutions.create,"function");
 assert.equal(typeof runtime.workflowExecutions.get,"function");
 assert.equal(typeof runtime.workflowExecutions.resumeAfterApproval,"function");
 assert.equal(typeof runtime.workflowExecutions.setRunState,"function");
 assert.equal(typeof runtime.workflowExecutions.setNodeState,"function");
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.storageReady,true,JSON.stringify(status.workflowExecution.repository));
 assert.equal(status.workflowExecution.runtimeReady,false);
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.equal(status.workflowExecution.blocker,"SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED");
 assert.ok(status.workflowExecution.blockers.includes("SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED"));
 assert.ok(status.workflowExecution.blockers.includes("NEON_WORKFLOW_WORKER_DISABLED"));
 await runtime.close();
});

test("clears the SQLite workflow-definition blocker only when Supabase definition storage is explicitly enabled",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env:{...env,CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true"},pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.ok(!status.workflowExecution.blockers.includes("SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED"));
 assert.ok(status.workflowExecution.blockers.includes("NEON_WORKFLOW_WORKER_DISABLED"));
 await runtime.close();
});

test("workflow runtime reports privilege drift separately from a missing migration",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:true,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.storageReady,false);
 assert.equal(status.workflowExecution.blocker,"NEON_WORKFLOW_ROLE_PRIVILEGES_INVALID");
 await runtime.close();
});

test("workflow execution readiness remains isolated from other Neon runtime readiness",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:false,nodes_ready:false,create_ready:false,read_ready:false,list_ready:false,resume_ready:false,run_state_ready:false,node_state_ready:false,api_create_allowed:false,api_read_allowed:false,api_list_allowed:false,api_resume_allowed:false,api_cancel_allowed:false,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.ready,true);
 assert.equal(status.workflowExecution.storageReady,false);
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.equal(status.workflowExecution.blocker,"NEON_WORKFLOW_MIGRATION_NOT_READY");
 await runtime.close();
});

test("composes the workflow financial quote service from an explicit estimator and the shared credit policy",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,approval_resolver_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool,quoteCustomerCredits:({currency,amountMicros})=>currency==="USD"?Math.ceil(amountMicros/10000):0,
  workflowQuoteNode:async()=>null,workflowAuthorizeProjectWrite:async()=>true});
 assert.equal(typeof runtime.workflowQuoteService,"function");
 assert.equal(runtime.workflowQuoteService.constructor.name,"AsyncFunction");
 await runtime.close();
});
 
test("composes provider-node quoting from a source-backed rate-card resolver",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,approval_resolver_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool,
  quoteCustomerCredits:({currency,amountMicros})=>currency==="USD"?Math.ceil(amountMicros/10000):0,
  workflowDescribeProviderNode:async()=>({provider:"runway",model:"seedance2_5",currency:"USD",
   request:{model:"seedance2_5",duration:5},usage:{outputVideoSeconds:5}}),
  workflowProviderRateCardResolver:async({at})=>({provider:"runway",model:"seedance2_5",currency:"USD",
   rateCardVersion:"2026-12-03.1",billingUnit:"video_second",videoSecondMinor:68,effectiveFrom:"2026-12-01T00:00:00.000Z",
   sourceType:"provider_pricing",sourceReference:"Official pricing",sourceUrl:"https://dev.runway.com/pricing",
   sourceCheckedAt:at,sourceFingerprint:"a".repeat(64),verificationStatus:"source_linked",
   pricingDimensions:{minGenerationMinor:80}})
 });
 assert.equal(typeof runtime.workflowProviderCostEstimator,"function");
 assert.equal(typeof runtime.workflowQuoteService,"function");
 const estimate=await runtime.workflowProviderCostEstimator({nodeId:"video"});
 assert.equal(estimate.estimatedAmount,"3.400000");
 assert.equal(estimate.pricingEvidence.rateCardVersion,"2026-12-03.1");
 await runtime.close();
});
 
test("composes verified provider actual-cost settlement with the shared customer-credit policy",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 let creditInput;
 const runtime=await createNeonStagingRuntime({env,pool,
  quoteCustomerCredits:async input=>{creditInput=input;return Math.ceil(input.amountMicros/10000);},
  workflowProviderEvidenceResolver:async({reservation})=>({
   actualAmount:"0.750000",evidenceType:"provider_task_receipt",
   evidenceReference:"provider://runway/tasks/task-252",evidenceId:"task-receipt-252",providerTaskId:"task-252"
  })
 });
 assert.equal(typeof runtime.workflowSettlementResolver,"function");
 const reservation={nodeId:"video",provider:"runway",model:"seedance2_5",currency:"USD",
  requestHash:"a".repeat(64),approvalId:"523e4567-e89b-42d3-a456-426614174000",reservedAmount:"1.000000"};
 const result=await runtime.workflowSettlementResolver({
  run:{id:"323e4567-e89b-42d3-a456-426614174000",ownerId:"123e4567-e89b-42d3-a456-426614174000",projectId:"223e4567-e89b-42d3-a456-426614174000"},
  job:{id:"423e4567-e89b-42d3-a456-426614174000",owner_id:"123e4567-e89b-42d3-a456-426614174000"},
  financialContext:{state:"reserved",currency:"USD",reservedCredits:100,quoteHash:"b".repeat(64),projectId:"223e4567-e89b-42d3-a456-426614174000",
   quoteSnapshot:{providerLines:[{...reservation}]},providerReservations:[reservation]},
  outputs:{video:{providerTaskId:"task-252"}},checkpoints:[],status:"completed",output:{video:{ok:true}}
 });
 assert.equal(result.actualCredits,75);
 assert.equal(result.providerEvidence[0].providerTaskId,"task-252");
 assert.equal(creditInput.amountMicros,750000);
 assert.equal(creditInput.currency,"USD");
 await runtime.close();
});
 
test("requires one authoritative provider settlement path and the shared credit policy",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 await assert.rejects(createNeonStagingRuntime({env,pool,workflowProviderEvidenceResolver:async()=>null}),
  /shared server-side customer-credit policy/);
 await assert.rejects(createNeonStagingRuntime({env,pool,quoteCustomerCredits:async()=>0,
  workflowSettlementResolver:async()=>({actualCredits:0,providerEvidence:[]}),
  workflowProviderEvidenceResolver:async()=>null}),/either a complete workflow settlement resolver/);
});
 
test("Neon runtime is opt-in and refuses an unapproved branch name", async () => {
  await assert.rejects(() => createNeonStagingRuntime({ env: { ...env, NEON_STAGING_RUNTIME_ENABLED: "false" }, pool: { query() {} } }), /disabled/);
  await assert.rejects(() => createNeonStagingRuntime({ env: { ...env, NEON_STAGING_BRANCH_NAME: "production" }, pool: { query() {} } }), /explicitly named/);
});

test("composes Neon queue, submission and financial adapters without network activity", async () => {
  const calls = [];
  let ended = 0;
  const pool = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() { ended++; }
  };
  const runtime = await createNeonStagingRuntime({ env, pool });
  assert.equal(runtime.backend, "neon-postgres");
  assert.equal(runtime.branch, "executive-visuals-staging");
  assert.equal(typeof runtime.queue.claim, "function");
  assert.equal(typeof runtime.submissions.prepare, "function");
  assert.equal(typeof runtime.financials.reserve, "function");
  assert.equal(typeof runtime.customerCredits.settleJob, "function");
  assert.equal(typeof runtime.videoEnqueue.enqueueVideoGenerationJob, "function");
  assert.equal(calls.length, 0, "composition must not perform I/O");

  const status = await runtime.checkReadiness();
  assert.equal(status.ready, true);
  assert.equal(status.queue.ready, true);
  assert.equal(status.financials.ready, true);
  assert.equal(status.videoEnqueue.ready, true);
  assert.equal(calls.length, 8, "readiness also probes the workflow asset and provider-operation repositories");
  assert.equal(typeof runtime.batch178Repositories.audio.recordDubbingSubmission, "function");
  assert.equal(status.batch178Persistence.ready, false, "Batch 178 persistence remains gated until its owner-RLS migration is applied and verified");

  await runtime.close();
  await runtime.close();
  assert.equal(ended, 1);
  await assert.rejects(() => runtime.checkReadiness(), /closed/);
});

test("readiness includes private storage when an adapter is explicitly supplied", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() {}
  };
  const storage = { async checkReadiness() { return { ready: false, storage: "private", provider: "neon-object-storage" }; } };
  const runtime = await createNeonStagingRuntime({ env, pool, storage });
  const status = await runtime.checkReadiness();
  assert.equal(status.ready, false);
  assert.equal(status.storage.ready, false);
  await runtime.close();
});


test("Neon runtime exposes the multi-shot approval bridge only with an explicit server credit quote policy", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true, approval_read_rpc_ready: true, approval_read_allowed: true, approval_shot_read_rpc_ready: true, approval_shot_read_allowed: true, shot_lifecycle_ready: true}] };
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() { throw new Error("No transaction should be opened during composition or readiness."); },
    async end() {}
  };
  const runtime = await createNeonStagingRuntime({ env, pool, enableVideoApprovals: true, quoteCustomerCredits: ({ amountMicros }) => Math.ceil(amountMicros / 10000) });
  assert.equal(typeof runtime.videoApprovals.approvals.register, "function");
  assert.equal(typeof runtime.videoApprovals.approvals.enqueue, "function");
  const status = await runtime.checkReadiness();
  assert.equal(status.videoApprovals.ready, true);
  assert.equal(status.applicationDispatchReady, false, "approval dispatch must remain blocked until private storage is ready");
  assert.equal(status.workerReady, false);
  assert.equal(status.videoWorker.configured, false);
  assert.equal(status.storage, null);
  await runtime.close();
});

test("Neon worker and application dispatch have independent readiness gates", async () => {
  let ended = 0;
  let storageReady = false;
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true, approval_read_rpc_ready: true, approval_read_allowed: true, approval_shot_read_rpc_ready: true, approval_shot_read_allowed: true, shot_lifecycle_ready: true}] };
      throw new Error("Unexpected query");
    },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; },
    async end() { ended++; }
  };
  const storage = { async checkReadiness() { return { ready: storageReady, provider: "private-test-storage" }; } };
  const workerEnv = { ...env, NEON_STAGING_APPLICATION_DISPATCH_ENABLED: "true",
    CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" };
  const adapter = { provider: "runway", model: "gen4.5",
    async submit() {}, async getStatus() {}, async ingestOutputs() { return { assetIds: [] }; },
    async resolveActualCost() { return { amount: 1, actualCredits: 1, currency: "USD", evidenceReference: "receipt" }; } };
  const runtime = await createNeonStagingRuntime({
    env: workerEnv, pool, storage, includeStorage: true,
    enableVideoApprovals: true,
    quoteCustomerCredits: () => 100,
    workerAdapters: [adapter], workerAuthorizeJob: async () => true, workerId: "neon-staging-worker"
  });
  assert.deepEqual(runtime.videoWorker.listSupported(), ["runway:gen4.5"]);
  const blocked = await runtime.checkReadiness();
  assert.equal(blocked.videoWorker.configured, true);
  assert.equal(blocked.videoWorker.running, false);
  assert.equal(blocked.applicationDispatchReady, false);
  assert.equal(blocked.workerReady, false);
  await assert.rejects(runtime.startVideoWorker(), /worker, financial and private-storage readiness/);
  assert.equal(runtime.videoWorker !== null, true);
  await runtime.close();
  assert.equal(ended, 1);
});

test("Neon worker composition requires private storage and a complete authorization contract", async () => {
  const pool = { async query() { return { rows: [] }; }, async end() {} };
  const adapter = { provider: "runway", model: "gen4.5",
    async submit() {}, async getStatus() {}, async ingestOutputs() {}, async resolveActualCost() {} };
  await assert.rejects(createNeonStagingRuntime({
    env: { ...env, CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" },
    pool, quoteCustomerCredits: () => 100, workerAdapters: [adapter], workerAuthorizeJob: async () => true, workerId: "worker"
  }), /private object storage/);
});

test("Neon approval dispatch readiness fails closed when the worker or private storage is absent", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true, approval_read_rpc_ready: true, approval_read_allowed: true, approval_shot_read_rpc_ready: true, approval_shot_read_allowed: true, shot_lifecycle_ready: true}] };
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() {
      return { async query() { return { rows: [] }; }, release() {} };
    },
    async end() {}
  };
  const runtime = await createNeonStagingRuntime({ env, pool,
    enableVideoApprovals: true, quoteCustomerCredits: () => 100 });
  const status = await runtime.checkReadiness();
  assert.equal(status.ready, true);
  assert.equal(status.videoApprovals.ready, true);
  assert.equal(status.applicationDispatchReady, false);
  assert.equal(status.workerReady, false);
  assert.equal(status.videoWorker.configured, false);
  await assert.rejects(runtime.startVideoWorker(), /not configured/);
  await runtime.close();
});


test("application dispatch can be ready without an embedded worker process", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true, approval_read_rpc_ready: true, approval_read_allowed: true, approval_shot_read_rpc_ready: true, approval_shot_read_allowed: true, shot_lifecycle_ready: true}] };
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; },
    async end() {}
  };
  const storage = { async checkReadiness() { return { ready: true, provider: "private-test-storage" }; } };
  const runtime = await createNeonStagingRuntime({
    env, pool, storage, includeStorage: true,
    enableVideoApprovals: true,
    quoteCustomerCredits: () => 100
  });
  const status = await runtime.checkReadiness();
  assert.equal(status.applicationDispatchReady, true);
  assert.equal(status.workerReady, false);
  assert.equal(status.videoWorker.configured, false);
  await assert.rejects(runtime.startVideoWorker(), /not configured/);
  await runtime.close();
});

test("dedicated worker can start without the web process approval bridge", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass('executive_visuals.workflow_assets')")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true, reserve_upload_ready: true, complete_upload_ready: true, cancel_upload_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() {}
  };
  const storage = { async checkReadiness() { return { ready: true }; } };
  const adapter = {
    provider: "fal", model: "fal-ai/wan/v2.7/text-to-video",
    async submit() {}, async getStatus() {},
    async ingestOutputs() { return { assetIds: [] }; },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test" }; }
  };
  const runtime = await createNeonStagingRuntime({
    env: { ...env, CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" },
    pool, storage, includeStorage: true,
    quoteCustomerCredits: () => 100,
    workerAdapters: [adapter], workerAuthorizeJob: async () => true, workerId: "worker-test"
  });
  const status = await runtime.checkReadiness();
  assert.equal(status.applicationDispatchReady, false);
  assert.equal(status.workerReady, true);
  assert.equal((await runtime.startVideoWorker()).started, true);
  await runtime.close();
});


test("Neon staging runtime rejects an injected noncanonical object bucket", async () => {
  const pool = { async query() { return { rows: [] }; }, async end() {} };
  await assert.rejects(createNeonStagingRuntime({
    env, pool, includeStorage: true,
    storage: { bucket: "custom-media", async checkReadiness() { return { ready: true }; } }
  }), /canonical executive-visuals-media bucket/);
});

test("dedicated worker runtime accepts only the separate worker login URL", async () => {
  let poolOptions;
  class FakePool {
    constructor(options) { poolOptions = options; }
    async query() { return { rows: [] }; }
    async end() {}
  }
  const workerUrl = "postgresql://executive_visuals_worker_login:worker-secret@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals_clean?sslmode=require";
  const workerEnv = {
    ...env,
    NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
    NEON_STAGING_BRANCH_NAME: "staging",
    NEON_STAGING_PROJECT_ID: "hidden-boat-85273783",
    NEON_STAGING_BRANCH_ID: "br-rapid-cherry-bemy096c",
    NEON_STAGING_ENDPOINT_ID: "ep-floral-bird-bew4kq75",
    NEON_STAGING_DATABASE_NAME: "executive_visuals_clean",
    NEON_DATABASE_URL: workerUrl
  };
  const runtime = await createNeonStagingRuntime({ env: workerEnv, Pool: FakePool });
  assert.equal(new URL(poolOptions.connectionString).username, "executive_visuals_worker_login");
  assert.equal(runtime.identity.databaseName, "executive_visuals_clean");
  await runtime.close();
});

test("composes the fenced workflow worker only with an explicit worker role, executor and authorization callback",async()=>{
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_DATABASE_URL:"postgresql://executive_visuals_worker_login:worker-password@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"};
 const workflowQuoteService=async()=>({quoteHash:"a".repeat(64)});
 const workflowAuthorizeProjectWrite=async()=>true;
 const workflowSettlementResolver=async()=>({actualCredits:0,providerEvidence:[]});
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_worker_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:false,api_create_allowed:false,api_legacy_create_allowed:false,worker_financial_finalize_allowed:true,worker_financial_context_allowed:true,api_read_allowed:false,api_list_allowed:false,api_resume_allowed:false,api_cancel_allowed:false,worker_run_allowed:true,worker_node_allowed:true}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env:workerEnv,pool,includeStorage:true,
  storage:{async checkReadiness(){return{ready:true};},async remove(){return true;}},
  workerId:"workflow-worker-runtime-test",workerAuthorizeJob:async()=>true,
  workflowWorkspaceContext:async({ownerId,projectId})=>({document:{knowledgeRecords:[]},revision:2,updatedAt:"2026-12-13T00:00:00.000Z"}),
  createWorkflowNodeExecutor:async context=>{
   assert.equal(typeof context.workflowWorkspaceContext,"function");
   assert.equal(typeof context.queue.claim,"function");
   assert.equal(typeof context.repository.setNodeState,"function");
   assert.equal(typeof context.storage.checkReadiness,"function");
   assert.equal(typeof context.workflowAssets.get,"function");
   assert.equal(typeof context.financials.settleJob,"function");
   assert.equal(typeof context.authorizeJob,"function");
   const executor=async()=>({ok:true});
   Object.defineProperty(executor,"composition",{value:{video:true,image:true,audio:false,translation:false}});
   return executor;
  },enableBatch178Persistence:false});
 const status=await runtime.checkReadiness();
 assert.equal(typeof runtime.workflowWorker.runCycle,"function");
 assert.equal(typeof runtime.workflowAssetCleanupWorker.runCycle,"function");
 assert.equal(status.workflowExecution.assetCleanupReady,true);
 assert.equal(status.workflowExecution.storageReady,true);
 assert.equal(status.workflowExecution.runtimeReady,true);
 assert.equal(status.workflowExecution.workspaceContextReady,true);
 assert.equal(status.workflowExecution.videoExecutionReady,true);
 assert.equal(status.workflowExecution.imageExecutionReady,true);
 assert.equal(status.workflowExecution.audioExecutionReady,false);
 assert.equal(status.workflowExecution.translationExecutionReady,false);
 assert.deepEqual(status.workflowExecution.providerComposition,{video:true,image:true,audio:false,translation:false});
 assert.equal(status.workflowExecution.nodeCapabilities.nodes["video.generate"].ready,true);
 assert.equal(status.workflowExecution.nodeCapabilities.nodes["image.generate"].ready,true);
 assert.equal(status.workflowExecution.nodeCapabilities.nodes["audio.speech.generate"].ready,false);
 assert.equal(status.workflowExecution.nodeCapabilities.nodes["video.translate"].ready,false);
 assert.equal(status.workflowExecution.blocker,"SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED");
 assert.equal(status.workflowExecution.dispatchReady,false);
 await runtime.close();
});

test("composes the built-in fail-closed Neon node executor without a custom factory",async()=>{
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true"};
 const pool={async query(){return{rows:[]};},async end(){}};
 const runtime=await createNeonStagingRuntime({env:workerEnv,pool,workerId:"worker",workerAuthorizeJob:async()=>true});
 assert.equal(typeof runtime.workflowWorker.runCycle,"function");
 assert.equal(typeof runtime.workflowAssets.get,"function");
 await runtime.close();
});

test("API dispatch readiness requires the explicit external worker release assertion",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass('executive_visuals.workflow_runs')"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("to_regclass('executive_visuals.workflow_assets')"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env:{...env,NEON_WORKFLOW_WORKER_RELEASE_READY:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true"},pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.runtimeReady,true);
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.equal(status.workflowExecution.blocker,"SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED");
 assert.ok(status.workflowExecution.blockers.includes("WORKFLOW_FINANCIAL_QUOTE_SERVICE_NOT_CONFIGURED"));
 assert.ok(status.workflowExecution.blockers.includes("WORKFLOW_FINANCIAL_SETTLEMENT_RESOLVER_NOT_CONFIGURED"));
 assert.ok(status.workflowExecution.blockers.includes("WORKFLOW_PROVIDER_COST_RECONCILIATION_NOT_CONFIGURED"));
 assert.ok(status.workflowExecution.blockers.includes("WORKFLOW_CANCELLATION_FINANCIAL_SETTLEMENT_NOT_CONFIGURED"));
 await runtime.close();
});


test("composes the workflow application with separate read, write, approval and audit boundaries",async()=>{
 const calls=[];
 const pool={async query(){return{rows:[]};},async end(){}};
 const runtime=await createNeonStagingRuntime({
  env:{...env,NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true"},
  pool,
  workflowQuoteService:async()=>({quote:{},providerReservations:[]}),
  workflowAuthorizeProjectWrite:async input=>{calls.push(["write",input]);return false;},
  workflowAuthorizeProjectRead:async input=>{calls.push(["read",input]);return true;},
  workflowAuthorizeProjectApproval:async input=>{calls.push(["approval",input]);return true;},
  workflowAudit:async(...args)=>calls.push(["audit",...args])
 });
 assert.equal(typeof runtime.workflowExecutionApplication.create,"function");
 const result=await runtime.workflowExecutionApplication.create({
  runId:"523e4567-e89b-42d3-a456-426614174000",
  workflowId:"423e4567-e89b-42d3-a456-426614174000",
  actorId:"123e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",
  revision:1,snapshotHash:"a".repeat(64),snapshot:{nodes:[],edges:[]},nodes:[]
 });
 assert.equal(result.status,404);
 assert.deepEqual(calls,[["write",{actorId:"123e4567-e89b-42d3-a456-426614174000",projectId:"223e4567-e89b-42d3-a456-426614174000"}]]);
 await runtime.close();
});

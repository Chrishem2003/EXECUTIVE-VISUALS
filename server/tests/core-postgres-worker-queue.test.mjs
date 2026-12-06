import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresWorkerQueue } from "../core-postgres-worker-queue.mjs";

const TOKEN="123e4567-e89b-42d3-a456-426614174000";
function poolWith(queryImpl){
 const calls=[];
 const client={async query(sql,values=[]){calls.push({sql,values});return queryImpl(sql,values);},release(){}};
 return {calls,pool:{async connect(){return client;},async query(sql,values=[]){calls.push({sql,values});return queryImpl(sql,values);}}};
}
const row=(overrides={})=>({
 id:"job-1",owner_id:"actor-1",project_id:"project-1",job_type:"workflow.execute",
 status:"running",progress:5,input_json:'{"workflowId":"wf-1"}',output_json:null,error_json:null,
 attempt_count:1,max_attempts:3,available_at:null,lease_owner:"worker-a",
 lease_token:TOKEN,lease_expires_at:"2026-12-06T21:00:00.000Z",
 lease_heartbeat_at:"2026-12-06T20:58:30.000Z",cancel_requested_at:null,
 created_at:"2026-12-06T20:00:00.000Z",updated_at:"2026-12-06T20:58:30.000Z",
 started_at:"2026-12-06T20:58:30.000Z",completed_at:null,...overrides
});
test("worker queue claims a single job with a fresh fenced lease",async()=>{
 const {pool,calls}=poolWith(async(sql,values)=>({rows:[row({lease_token:values[1]})]}));
 const queue=createCorePostgresWorkerQueue({pool,idFactory:()=>TOKEN});
 const job=await queue.claim("worker-a",{leaseSeconds:120,jobTypes:["workflow.execute"]});
 assert.equal(job.id,"job-1");assert.equal(job.leaseToken,TOKEN);assert.equal(job.input.workflowId,"wf-1");
 assert.match(calls[0].sql,/claim_next_job_v1/);assert.deepEqual(calls[0].values,["worker-a",TOKEN,120,["workflow.execute"]]);
});
test("worker queue returns null for an empty claim and rejects malformed filters",async()=>{
 const {pool}=poolWith(async()=>({rows:[]}));
 const queue=createCorePostgresWorkerQueue({pool,idFactory:()=>TOKEN});
 assert.equal(await queue.claim("worker-a"),null);
 await assert.rejects(queue.claim("worker-a",{jobTypes:[]}),/jobTypes/);
 await assert.rejects(queue.claim("worker-a",{leaseSeconds:10}),/leaseSeconds/);
});
test("worker queue fences renew, assert, cancellation and settlement by lease token",async()=>{
 const {pool,calls}=poolWith(async(sql,values)=>{
  if(sql.includes("renew_job_lease"))return {rows:[{renewed:true}]};
  if(sql.includes("assert_job_lease"))return {rows:[{valid:true}]};
  if(sql.includes("job_cancellation_requested"))return {rows:[{requested:false}]};
  if(sql.includes("settle_job"))return {rows:[{settled:true}]};
  return {rows:[]};
 });
 const queue=createCorePostgresWorkerQueue({pool});
 assert.equal(await queue.renew("job-1","worker-a",TOKEN),true);
 assert.equal(await queue.assertLease("job-1","worker-a",TOKEN),true);
 assert.equal(await queue.cancellationRequested("job-1","worker-a",TOKEN),false);
 assert.equal(await queue.settle("job-1","worker-a",TOKEN,{status:"succeeded",output:{assetId:"asset-1"}}),true);
 const settlement=calls.find(x=>x.sql.includes("settle_job"));
 assert.equal(settlement.values[3],"succeeded");assert.equal(settlement.values[4],'{"assetId":"asset-1"}');
 await assert.rejects(queue.settle("job-1","worker-a",TOKEN,{status:"queued"}),/Unsupported/);
});
test("worker queue releases a fenced lease into the approval-review state",async()=>{
 const {pool,calls}=poolWith(async(sql)=>({rows:[{status:"reviewing"}]}));
 const queue=createCorePostgresWorkerQueue({pool});
 assert.equal(await queue.pauseForApproval("job-1","worker-a",TOKEN,{details:{runId:"run-1",nodeId:"approval"}}),"reviewing");
 assert.ok(calls.some(x=>x.sql.includes("pause_job_for_approval_v1")));
});
test("worker queue exposes bounded expired-lease recovery and actor-scoped cancellation",async()=>{
 const {pool,calls}=poolWith(async(sql)=>sql.includes("recover_expired_jobs")?{rows:[{recovered:3}]}:{rows:[{status:"running"}]});
 const queue=createCorePostgresWorkerQueue({pool});
 assert.equal(await queue.recoverExpired({limit:20}),3);
 assert.equal(await queue.cancel("actor-1","job-1"),"running");
 assert.ok(calls.some(x=>x.sql.includes("request_job_cancellation")));
 await assert.rejects(queue.recoverExpired({limit:0}),/limit/);
});

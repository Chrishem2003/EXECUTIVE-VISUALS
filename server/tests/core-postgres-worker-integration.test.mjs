import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createCorePostgresProjectRepository } from "../core-postgres-project-repository.mjs";
import { createCorePostgresRuntimeRepository } from "../core-postgres-runtime-repository.mjs";
import { createCorePostgresWorkerQueue } from "../core-postgres-worker-queue.mjs";

test("PostgreSQL worker claims, renews, cancels, retries and recovers with lease fencing",{skip:!process.env.CORE_POSTGRES_TEST_URL},async()=>{
 const pool=new Pool({connectionString:process.env.CORE_POSTGRES_TEST_URL,max:2,ssl:false});
 const projects=createCorePostgresProjectRepository(pool),runtime=createCorePostgresRuntimeRepository(pool),queue=createCorePostgresWorkerQueue({pool});
 const suffix=randomUUID(),actor="worker-owner-"+suffix,projectId="worker-project-"+suffix,workflowId="worker-wf-"+suffix;
 try{
  await runtime.ensureActorIdentity(actor,{email:actor+"@example.invalid",authSource:"supabase"});
  await projects.createProject(actor,{id:projectId,name:"Worker queue integration",settings:{}});
  const workflow=await runtime.createWorkflow(actor,{id:workflowId,projectId,name:"Worker queue integration",graph:{nodes:[],edges:[]}});
  const first=await runtime.enqueueWorkflowRun(actor,{workflowId:workflow.id,idempotencyKey:"worker-first-"+suffix});
  const claimed=await queue.claim("integration-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(claimed.id,first.job.id);assert.equal(claimed.attemptCount,1);assert.ok(claimed.leaseToken);
  assert.equal(await queue.renew(claimed.id,"integration-worker",claimed.leaseToken,{leaseSeconds:60}),true);
  assert.equal(await queue.cancel(actor,claimed.id),"running");
  assert.equal(await queue.cancellationRequested(claimed.id,"integration-worker",claimed.leaseToken),true);
  assert.equal(await queue.settle(claimed.id,"integration-worker",claimed.leaseToken,{status:"cancelled",error:{code:"JOB_CANCELLED"}}),true);

  const second=await runtime.enqueueWorkflowRun(actor,{workflowId:workflow.id,idempotencyKey:"worker-second-"+suffix});
  const secondClaim=await queue.claim("integration-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(secondClaim.id,second.job.id);
  assert.equal(await queue.settle(secondClaim.id,"integration-worker",secondClaim.leaseToken,{status:"retry",error:{code:"TEMPORARY"},retryDelaySeconds:3600}),true);
  const secondRun=await runtime.getWorkflowRun(actor,second.run.id);
  assert.equal(secondRun.job.status,"queued");

  const third=await runtime.enqueueWorkflowRun(actor,{workflowId:workflow.id,idempotencyKey:"worker-third-"+suffix});
  const thirdClaim=await queue.claim("integration-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(thirdClaim.id,third.job.id);
  const client=await pool.connect();
  try{
   await client.query("BEGIN");
   await client.query("SELECT set_config('app.current_user_id',$1,true)",[actor]);
   await client.query("UPDATE executive_visuals_core.jobs SET attempt_count=8,max_attempts=10,lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=$1",[third.job.id]);
   await client.query("COMMIT");
  }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  assert.equal(await queue.recoverExpired({limit:10}),1);
  const thirdRun=await runtime.getWorkflowRun(actor,third.run.id);
  assert.equal(thirdRun.job.status,"queued");
  assert.equal(thirdRun.job.leaseToken,undefined);
  // Recovery intentionally applies exponential retry backoff. This test is
  // isolating lease fencing, so make this recovered job immediately eligible
  // after verifying that it was requeued; retry timing is covered separately.
  const reclaimClient=await pool.connect();
  try{
   await reclaimClient.query("BEGIN");
   await reclaimClient.query("SELECT set_config('app.current_user_id',$1,true)",[actor]);
   await reclaimClient.query("UPDATE executive_visuals_core.jobs SET available_at='2000-01-01T00:00:00.000Z' WHERE id=$1 AND status='queued'",[third.job.id]);
   await reclaimClient.query("COMMIT");
  }catch(error){await reclaimClient.query("ROLLBACK");throw error;}finally{reclaimClient.release();}

  // A recovered job receives a new lease identity. The expired worker must
  // not be able to renew or settle it after another worker has reclaimed it.
  const reclaimedThird=await queue.claim("replacement-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(reclaimedThird.id,third.job.id);
  assert.notEqual(reclaimedThird.leaseToken,thirdClaim.leaseToken);
  assert.equal(await queue.renew(third.job.id,"integration-worker",thirdClaim.leaseToken,{leaseSeconds:60}),false);
  assert.equal(await queue.settle(third.job.id,"integration-worker",thirdClaim.leaseToken,{status:"succeeded",output:{staleWorker:true}}),false);
  assert.equal(await queue.settle(reclaimedThird.id,"replacement-worker",reclaimedThird.leaseToken,{status:"failed",error:{code:"INTEGRATION_CLEANUP"}}),true);

  const fourth=await runtime.enqueueWorkflowRun(actor,{workflowId:workflow.id,idempotencyKey:"worker-fourth-"+suffix});
  const fourthClaim=await queue.claim("integration-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(fourthClaim.id,fourth.job.id);
  assert.equal(await queue.cancel(actor,fourth.job.id),"running");
  const cancelClient=await pool.connect();
  try{
   await cancelClient.query("BEGIN");
   await cancelClient.query("SELECT set_config('app.current_user_id',$1,true)",[actor]);
   await cancelClient.query("UPDATE executive_visuals_core.jobs SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=$1",[fourth.job.id]);
   await cancelClient.query("COMMIT");
  }catch(error){await cancelClient.query("ROLLBACK");throw error;}finally{cancelClient.release();}
  assert.equal(await queue.recoverExpired({limit:10}),1);
  const fourthRun=await runtime.getWorkflowRun(actor,fourth.run.id);
  assert.equal(fourthRun.job.status,"cancelled");

  const fifth=await runtime.enqueueWorkflowRun(actor,{workflowId:workflow.id,idempotencyKey:"worker-fifth-"+suffix});
  const fifthClaim=await queue.claim("integration-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(fifthClaim.id,fifth.job.id);
  assert.equal((await runtime.transitionWorkflowRun(actor,fifth.run.id,"running",{expectedStatus:"queued"})).status,"running");
  assert.equal((await runtime.transitionWorkflowRun(actor,fifth.run.id,"completed",{expectedStatus:"running"})).status,"completed");
  assert.equal((await runtime.getWorkflowRun(actor,fifth.run.id)).job.status,"running");
  assert.equal(await queue.settle(fifthClaim.id,"integration-worker",fifthClaim.leaseToken,{status:"succeeded",output:{completed:true}}),true);
  assert.equal((await runtime.getWorkflowRun(actor,fifth.run.id)).job.status,"succeeded");

  const sixth=await runtime.enqueueWorkflowRun(actor,{workflowId:workflow.id,idempotencyKey:"worker-sixth-"+suffix});
  const sixthClaim=await queue.claim("integration-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(sixthClaim.id,sixth.job.id);
  await runtime.transitionWorkflowRun(actor,sixth.run.id,"running",{expectedStatus:"queued"});
  await runtime.transitionWorkflowRun(actor,sixth.run.id,"awaiting_approval",{expectedStatus:"running"});
  assert.equal(await queue.pauseForApproval(sixthClaim.id,"integration-worker",sixthClaim.leaseToken,{details:{runId:sixth.run.id,nodeId:"approval"}}),"reviewing");
  assert.equal((await runtime.getWorkflowRun(actor,sixth.run.id)).job.status,"reviewing");
  assert.equal(await queue.cancel(actor,sixth.job.id),"cancelled");
  assert.equal((await runtime.getWorkflowRun(actor,sixth.run.id)).job.status,"cancelled");
 }finally{await pool.end();}
});

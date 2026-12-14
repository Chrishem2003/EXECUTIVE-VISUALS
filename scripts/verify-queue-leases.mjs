import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openDatabase } from "../server/db.mjs";
import { claimNextJob, completeJob, recoverExpiredJobs, renewJobLease } from "../server/queue.mjs";

const root=await mkdtemp(join(tmpdir(),"ev-queue-"));
const db=openDatabase(join(root,"queue.sqlite"));
const now="2026-10-31T12:00:00.000Z";
try{
 db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run("u1","queue@example.test");
 const insert=db.prepare("INSERT INTO jobs(id,owner_id,job_type,status,input_json,attempt_count,max_attempts,available_at) VALUES(?,?,'media.probe','queued','{}',0,2,?)");
 insert.run("ready","u1",null);
 insert.run("delayed","u1","2026-10-31T12:01:00.000Z");
 insert.run("finishable","u1",null);
 const first=claimNextJob(db,"worker-a",90000,now);
 assert.equal(first.id,"ready");
 assert.equal(first.attempt_count,1);
 assert.equal(first.lease_owner,"worker-a");
 const finishable=claimNextJob(db,"worker-finish",90000,now);
 assert.equal(finishable.id,"finishable");
 assert.equal(completeJob(db,"finishable","worker-finish",{assetId:"asset-1"},now),true,"the current lease owner can complete before expiry");
 assert.equal(db.prepare("SELECT status FROM jobs WHERE id='finishable'").get().status,"succeeded");
 assert.equal(completeJob(db,"finishable","worker-finish",{stale:true},now),false,"a terminal job cannot be completed twice");
 assert.equal(claimNextJob(db,"worker-b",90000,now),null,"a claimed job must not be claimed by another worker");
 assert.equal(renewJobLease(db,"ready","worker-b",90000,now),false,"a non-owner cannot renew a lease");
 assert.equal(renewJobLease(db,"ready","worker-a",90000,now),true);
 db.prepare("UPDATE jobs SET lease_expires_at=? WHERE id='ready'").run("2026-10-31T11:59:00.000Z");
 assert.equal(renewJobLease(db,"ready","worker-a",90000,now),false,"an expired worker lease cannot be revived");
 assert.equal(completeJob(db,"ready","worker-a",{stale:true},now),false,"an expired worker cannot complete a job");
 assert.equal(db.prepare("SELECT status FROM jobs WHERE id='ready'").get().status,"running");
 db.prepare("UPDATE jobs SET lease_expires_at=? WHERE id='ready'").run("2026-10-31T11:59:00.000Z");
 assert.equal(recoverExpiredJobs(db,now),1);
 const retried=db.prepare("SELECT * FROM jobs WHERE id='ready'").get();
 assert.equal(retried.status,"queued");
 assert.equal(retried.lease_owner,null);
 assert.equal(retried.error_json.includes("WORKER_LEASE_EXPIRED"),true);
 const second=claimNextJob(db,"worker-b",90000,"2026-10-31T12:00:02.000Z");
 assert.equal(second.id,"ready");
 assert.equal(second.attempt_count,2);
 db.prepare("UPDATE jobs SET lease_expires_at=? WHERE id='ready'").run("2026-10-31T11:59:00.000Z");
 assert.equal(recoverExpiredJobs(db,now),1);
 const failed=db.prepare("SELECT * FROM jobs WHERE id='ready'").get();
 assert.equal(failed.status,"failed","exhausted jobs must become terminal rather than loop forever");
 assert.equal(claimNextJob(db,"worker-c",90000,now),null,"future-scheduled jobs must not be claimed early");
 const legacy=db.prepare("INSERT INTO jobs(id,owner_id,job_type,status,input_json,attempt_count,max_attempts) VALUES('legacy','u1','media.probe','running','{}',1,2)").run();
 assert.equal(recoverExpiredJobs(db,now),1,"legacy running rows without leases must be recovered");
 assert.equal(db.prepare("SELECT status FROM jobs WHERE id='legacy'").get().status,"queued");

 db.prepare("INSERT INTO workflows(id,owner_id,name,graph_json,graph_hash) VALUES('wf-blocked','u1','Blocked workflow','{}','hash')").run();
 db.prepare("INSERT INTO jobs(id,owner_id,job_type,status,input_json,attempt_count,max_attempts,lease_expires_at) VALUES('workflow-blocked','u1','workflow.execute','running','{}',1,2,'2026-10-31T11:59:00.000Z')").run();
 db.prepare("INSERT INTO workflow_runs(id,workflow_id,owner_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id) VALUES('run-blocked','wf-blocked','u1',1,'hash','{}','blocked','workflow-blocked')").run();
 assert.equal(recoverExpiredJobs(db,now),1,"a blocked workflow's expired worker lease must be reconciled without retrying the workflow");
 const blockedJob=db.prepare("SELECT status,error_json,completed_at,available_at FROM jobs WHERE id='workflow-blocked'").get();
 assert.equal(blockedJob.status,"blocked","workflow-run block state must survive stale-worker recovery");
 assert.equal(blockedJob.available_at,null,"blocked workflow jobs must not be scheduled for retry");
 assert.equal(blockedJob.completed_at,now,"blocked queue jobs must become terminal");
 assert.equal(JSON.parse(blockedJob.error_json).code,"WORKFLOW_BLOCKED");
 assert.equal(db.prepare("SELECT event_type FROM job_events WHERE job_id='workflow-blocked' ORDER BY id DESC LIMIT 1").get().event_type,"job.blocked");

 // Neon owns durable workflow execution. The local SQLite worker must not
 // recover or claim legacy workflow.execute rows, while media jobs remain eligible.
 db.prepare("INSERT INTO jobs(id,owner_id,job_type,status,input_json,attempt_count,max_attempts,lease_expires_at) VALUES('workflow-expired','u1','workflow.execute','running','{}',1,2,'2026-10-31T11:59:00.000Z')").run();
 db.prepare("INSERT INTO jobs(id,owner_id,job_type,status,input_json,attempt_count,max_attempts) VALUES('workflow-queued','u1','workflow.execute','queued','{}',0,2)").run();
 db.prepare("INSERT INTO jobs(id,owner_id,job_type,status,input_json,attempt_count,max_attempts) VALUES('media-safe','u1','media.probe','queued','{}',0,2)").run();
 const neonQueueOptions={excludeJobTypes:["workflow.execute"]};
 assert.equal(recoverExpiredJobs(db,now,neonQueueOptions),0,"Neon mode must not recover legacy SQLite workflow leases");
 assert.equal(db.prepare("SELECT status FROM jobs WHERE id='workflow-expired'").get().status,"running");
 const mediaClaim=claimNextJob(db,"neon-mode-api-worker",90000,now,neonQueueOptions);
 assert.equal(mediaClaim.job_type,"media.probe","excluding workflows must not disable ordinary media jobs");
 assert.equal(db.prepare("SELECT status FROM jobs WHERE id='workflow-queued'").get().status,"queued","legacy workflow jobs must remain unclaimed");
 assert.throws(()=>claimNextJob(db,"worker",90000,now,{excludeJobTypes:[""]}),/excludeJobTypes/);
 assert.throws(()=>recoverExpiredJobs(db,now,{excludeJobTypes:[42]}),/excludeJobTypes/);
 console.log("Queue lease checks passed: exclusive claims, owner-only heartbeats, stale-worker recovery, bounded retries, delayed scheduling, blocked-workflow reconciliation and Neon/SQLite workflow isolation.");
}finally{db.close();await rm(root,{recursive:true,force:true});}

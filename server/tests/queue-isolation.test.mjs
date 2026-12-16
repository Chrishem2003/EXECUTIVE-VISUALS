import test from "node:test";
import assert from "node:assert/strict";
import { claimNextJob, recoverExpiredJobs } from "../queue.mjs";

const timestamp="2026-12-06T12:00:00.000Z";

function fakeDb({candidate={id:"media-job"},claimed=true,expired=[]}={}){
 const calls=[];
 const db={prepare(sql){return{
  get(...values){
   calls.push({kind:"get",sql,values});
   if(sql.includes("SELECT id FROM jobs"))return candidate;
   if(sql.includes("SELECT * FROM jobs"))return candidate?{...candidate,job_type:"media.transcode",status:"running",lease_owner:"local-worker"}:null;
   return null;
  },
  all(...values){calls.push({kind:"all",sql,values});return expired;},
  run(...values){calls.push({kind:"run",sql,values});return {changes:claimed?1:0};}
 };}};
 return {db,calls};
}

test("local worker excludes externally owned workflow jobs while still claiming media jobs",()=>{
 const {db,calls}=fakeDb({candidate:{id:"media-job"}});
 const job=claimNextJob(db,"local-worker",90000,timestamp,{excludeJobTypes:["workflow.execute"]});
 assert.equal(job.id,"media-job");
 const candidate=calls.find(x=>x.kind==="get"&&x.sql.includes("SELECT id FROM jobs"));
 assert.match(candidate.sql,/job_type NOT IN \(\?\)/);
 assert.deepEqual(candidate.values,[timestamp,"workflow.execute"]);
 const update=calls.find(x=>x.kind==="run");
 assert.match(update.sql,/job_type NOT IN \(\?\)/);
 assert.equal(update.values.at(-1),"workflow.execute");
});

test("local worker can claim ordinary media jobs when no workflow exclusion is configured",()=>{
 const {db,calls}=fakeDb({candidate:{id:"media-job"}});
 assert.equal(claimNextJob(db,"local-worker",90000,timestamp).id,"media-job");
 const candidate=calls.find(x=>x.kind==="get"&&x.sql.includes("SELECT id FROM jobs"));
 assert.doesNotMatch(candidate.sql,/job_type NOT IN/);
});

test("local worker does not claim a queue whose only eligible job type is excluded",()=>{
 const {db,calls}=fakeDb({candidate:null});
 assert.equal(claimNextJob(db,"local-worker",90000,timestamp,{excludeJobTypes:["workflow.execute"]}),null);
 assert.equal(calls.filter(x=>x.kind==="run").length,0);
});

test("local worker excludes externally owned workflow jobs from expired-lease recovery",()=>{
 const {db,calls}=fakeDb({expired:[]});
 assert.equal(recoverExpiredJobs(db,timestamp,{excludeJobTypes:["workflow.execute"]}),0);
 const query=calls.find(x=>x.kind==="all");
 assert.match(query.sql,/job_type NOT IN \(\?\)/);
 assert.deepEqual(query.values,[timestamp,"workflow.execute"]);
 assert.equal(calls.filter(x=>x.kind==="run").length,0);
});

test("queue exclusion configuration rejects malformed or duplicate job types",()=>{
 const {db}=fakeDb();
 assert.throws(()=>claimNextJob(db,"worker",90000,timestamp,{excludeJobTypes:["workflow.execute","workflow.execute"]}),/unique/);
 assert.throws(()=>recoverExpiredJobs(db,timestamp,{excludeJobTypes:[""]}),/unique non-empty/);
});

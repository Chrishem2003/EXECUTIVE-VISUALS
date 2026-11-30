import test from "node:test";
import assert from "node:assert/strict";
import { createNeonBatch178Repositories } from "../neon-batch178-repositories.mjs";

const ownerId="22222222-2222-4222-8222-222222222222";
const projectId="33333333-3333-4333-8333-333333333333";

function mockPool(){
 const calls=[];
 const client={
  async query(sql,values=[]){calls.push({sql:String(sql),values});return {rows:[],rowCount:0};},
  release(){calls.push({sql:"RELEASE",values:[]});}
 };
 return {calls,connect:async()=>client,query:async(sql,values=[])=>{calls.push({sql:String(sql),values});return {rows:[{audio:true,localization:true,vectors:true}],rowCount:1};}};
}

test("Batch 178 tenant reads set owner context transaction-locally before querying",async()=>{
 const pool=mockPool();
 const repos=createNeonBatch178Repositories({pool});
 const result=await repos.localization.getLocale({ownerId,projectId,targetLocale:"fr-FR"});
 assert.equal(result,null);
 assert.equal(pool.calls[0].sql,"BEGIN");
 assert.match(pool.calls[1].sql,/set_config\('app.owner_id',\$1,true\)/);
 assert.deepEqual(pool.calls[1].values,[ownerId]);
 assert.match(pool.calls[2].sql,/WHERE owner_id=\$1 AND project_id=\$2/);
 assert.equal(pool.calls[3].sql,"COMMIT");
 assert.equal(pool.calls[4].sql,"RELEASE");
});

test("Batch 178 tenant reads reject invalid owner IDs before acquiring a connection",async()=>{
 const pool=mockPool();
 const repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.vectors.list({ownerId:"not-a-uuid",projectId,limit:10}),/Owner ID must be a UUID/);
 assert.equal(pool.calls.length,0);
});
